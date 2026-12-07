import MB from "./VCB";
import "dotenv/config";
import { normalizeMbPayment, type MbTransaction } from "./payment";
import { loadMbDeliveryConfig } from "../../config/banks";
import { notifyBots } from "../../delivery/bots";
import { sendPaymentToCiCi } from "../../delivery/cici";
import type { PaymentTransaction } from "../../payments/transaction";
import { printMbHistory } from "./history";

// CiCi Billing FIX201 — MB Bank worker. Server là nguồn sự thật về thanh toán.
const username = process.env.VCB_USERNAME || "";
const password = process.env.VCB_PASSWORD || "";
const deviceId = process.env.VCB_DEVICE_ID || "";
const loadedConfig = loadMbDeliveryConfig();
if (loadedConfig === null) {
    console.log("Luồng VCB Bank đang tắt trong cấu hình.");
    process.exit(0);
}
const deliveryConfig = loadedConfig;
const receiverAccount = deliveryConfig.accountNumber;
if (deliveryConfig.botConfigError) {
    console.error(`⚠️ Thông báo bot: ${deliveryConfig.botConfigError}`);
}

if (!username || !password) throw new Error("Thiếu MB_USERNAME hoặc MB_PASSWORD");

const mb = new MB({ username, password });
const CHECK_INTERVAL = 60 * 1000;
const TIME_ZONE = "Asia/Ho_Chi_Minh";

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getToday(): string {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric",
    }).format(new Date());
}

async function getTodayTransactions(): Promise<MbTransaction[]> {
    // When configured, query the exact receiving account directly. MB business
    // accounts can be omitted from getBalance() even though history is accessible.
    const numbers = [receiverAccount];
    const today = getToday();
    const result: MbTransaction[] = [];
    for (const number of numbers) {
        try {
            console.log(`🔎 Truy vấn lịch sử MB: ****${number.slice(-4)}`);
            const transactions = await mb.getTransactionsHistory({
                accountNumber: number,
                fromDate: today,
                toDate: today,
            });
            if (!Array.isArray(transactions)) throw new Error("Invalid transaction history");
            for (const tx of transactions) {
                result.push({
                    accountNumber: number,
                    transactionDate: tx.transactionDate ?? null,
                    creditAmount: tx.creditAmount ?? null,
                    debitAmount: tx.debitAmount ?? null,
                    transactionDesc: tx.transactionDesc ?? "",
                    refNo: tx.refNo ?? null,
                });
            }
        } catch {
            console.error(`❌ Không lấy được lịch sử ****${number.slice(-4)}; sẽ thử lại vòng sau.`);
        }
    }
    return result;
}

async function runOnce(): Promise<void> {
    console.log(`\n🔍 Kiểm tra MB: ${new Date().toLocaleString("vi-VN", { timeZone: TIME_ZONE })}`);
    try {
        const transactions = await getTodayTransactions();
        if (deliveryConfig.showConsole) printMbHistory(transactions, "Lịch sử MB hôm nay");
        const paymentsForBots: PaymentTransaction[] = [];
        let sent = 0;
        let recorded = 0;
        for (const tx of transactions) {
            const amount = Number(tx.creditAmount ?? 0);
            if (!Number.isFinite(amount) || amount <= 0) continue; // Không gửi tiền ra.
            sent++;
            const payment = normalizeMbPayment(tx);
            if (!payment) continue;
            if (deliveryConfig.bots) paymentsForBots.push(payment);
            if (await sendPaymentToCiCi(payment, deliveryConfig)) recorded++;
        }
        console.log(`📊 Giao dịch tiền vào: ${sent} | Server xác nhận đã ghi nhận/đối soát: ${recorded}`);
        if (deliveryConfig.bots) await notifyBots(paymentsForBots, deliveryConfig.bots);
    } catch {
        console.error("❌ Lỗi vòng kiểm tra MB; sẽ thử lại vòng sau.");
    }
}

async function loop(): Promise<void> {
    console.log("🏦 CICI MB PAYMENT SERVICE | 60 giây | Chống trùng: CiCi Billing Database");
    console.log(`Tài khoản nhận: ****${receiverAccount.slice(-4)} | Truy vấn trực tiếp`);
    // Không chạy nhiều vòng chồng nhau. CiCi chịu trách nhiệm chống cộng tiền trùng.
    while (true) {
        await runOnce();
        await sleep(CHECK_INTERVAL);
    }
}

loop().catch(() => {
    console.error("❌ Worker MB dừng do lỗi nghiêm trọng.");
    process.exit(1);
});
