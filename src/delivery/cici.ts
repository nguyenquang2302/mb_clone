import type { MbDeliveryConfig, HistoryWebhookTarget } from "../config/banks";
import type { PaymentTransaction } from "../payments/transaction";
import { deliveryReceiptKey, openDeliveryReceipts } from "./receipts";

const requestTimeoutMs = 15_000;
const recordedCodes: Record<string, string> = {
    credited: "Đã cộng tiền vào ví",
    already_credited: "Đã cộng ví trước đó",
    order_paid: "Đã thanh toán đơn hàng",
    already_paid: "Đơn đã được ghi nhận trước đó",
    already_paid_by_cashier: "Đã ghi nhận khoản thu do thu ngân xác nhận trước đó",
    manual_linked: "Đã liên kết giao dịch với khoản ghi nhận thủ công",
    already_under_review: "Giao dịch đã nằm trong danh sách đối soát",
    already_refunded: "Giao dịch đã được hoàn tiền",
    already_unrelated: "Giao dịch đã được ghi nhận là không liên quan",
};

export async function sendPaymentToCiCi(payment: PaymentTransaction, config: MbDeliveryConfig): Promise<boolean> {
    if (payment.recipientAccount !== config.accountNumber) {
        console.warn("⚠️ Tài khoản nhận khác cấu hình worker; cần đối soát thủ công.");
        return false;
    }

    try {
        const response = await postPayment(payment, config);
        const result = await response.json().catch(() => null) as { code?: unknown } | null;
        const code = typeof result?.code === "string" ? result.code : "";
        if (response.ok && Object.hasOwn(recordedCodes, code)) {
            console.log(`✅ ${recordedCodes[code]} (${code})`);
            return true;
        }
        // CiCi records the payment before returning this conflict for manual review.
        if (response.status === 409 && code === "requires_review") {
            console.warn("⚠️ Server đã lưu giao dịch, cần đối soát thủ công.");
            return true;
        }
        if (response.status === 401) console.error("❌ HTTP 401: kiểm tra token MB Bank trong CiCi.");
        else if (response.status === 403) console.error("❌ HTTP 403: cần HTTPS hoặc HTTP cùng máy Server.");
        else if (code === "bank_settlement_not_enabled") console.error("❌ Đối soát MB Bank chưa bật trên Server.");
        else if (code === "recipient_not_configured") console.warn("⚠️ Tài khoản nhận khác cấu hình của CiCi.");
        else if (code === "bank_identity_conflict") console.error("❌ Mã giao dịch trùng nhưng dữ liệu khác; cần đối soát.");
        else if (code === "duplicate_bank_transaction_retry" || code === "database_busy") console.warn("⚠️ Server bận, sẽ gửi lại ở vòng sau.");
        else console.warn(`⚠️ Chưa xác nhận ghi nhận: HTTP ${response.status}.`);
        return false;
    } catch {
        console.error("❌ Gửi giao dịch sang CiCi thất bại hoặc hết thời gian chờ; sẽ thử lại ở vòng sau.");
        return false;
    }
}

export async function sendHistoryWebhook(payment: PaymentTransaction, target: HistoryWebhookTarget): Promise<boolean> {
    if (target.accountNumber !== undefined && payment.recipientAccount !== target.accountNumber) return false;
    try {
        const response = await postPayment(payment, target);
        if (response.ok) {
            await response.body?.cancel();
            return true;
        }
        if (response.status === 409) {
            const body = await response.json().catch(() => null) as { code?: unknown } | null;
            if (body?.code === "requires_review") {
                console.warn("Webhook ghi nhận giao dịch cần đối soát.");
                return true;
            }
        } else {
            await response.body?.cancel();
        }
        console.error(`Webhook trả HTTP ${response.status}.`);
    } catch {
        console.error("Gửi webhook thất bại hoặc hết thời gian chờ.");
    }
    return false;
}

export async function sendHistoryWebhooks(payments: readonly PaymentTransaction[], target: HistoryWebhookTarget,
    receiptsPath?: string): Promise<boolean> {
    const eligible = target.accountNumber === undefined ? payments :
        payments.filter(payment => payment.recipientAccount === target.accountNumber);
    let sent = 0;
    let skipped = 0;
    let failed = 0;
    try {
        const receipts = receiptsPath && eligible.length > 0 ? openDeliveryReceipts(receiptsPath) : undefined;
        try {
            for (const payment of eligible) {
                const key = receipts ? deliveryReceiptKey("Webhook", target.endpoint.href, payment) : undefined;
                if (key && receipts?.has(key)) {
                    skipped++;
                } else if (await sendHistoryWebhook(payment, target)) {
                    if (key) receipts?.record(key);
                    sent++;
                } else {
                    failed++;
                }
            }
        } finally {
            receipts?.close();
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xử lý được sổ gửi webhook.");
        return false;
    }

    const skippedText = skipped ? ` Bỏ qua ${skipped} giao dịch đã gửi.` : "";
    console.log(`Webhook đã nhận ${sent} giao dịch. Gửi lỗi: ${failed}.${skippedText}`);
    return failed === 0;
}

function postPayment(payment: PaymentTransaction, config: HistoryWebhookTarget): Promise<Response> {
    return fetch(config.endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(requestTimeoutMs),
        headers: {
            "Content-Type": "application/json",
            "Accept": "application/json",
            ...(config.token ? { "Authorization": `Bearer ${config.token}` } : {}),
        },
        body: JSON.stringify({ payment: {
            transaction_id: payment.transactionId,
            amount: payment.amountVnd,
            content: payment.content,
            date: payment.sourceDate,
            account_receiver: payment.recipientAccount,
            gate: payment.bank,
        } }),
    });
}
