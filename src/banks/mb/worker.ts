import MB from "./MB";
import { normalizeMbPayment, type MbTransaction } from "./payment";
import type { MbGatewayJob } from "../../config/banks";
import { setTimeout as delay } from "node:timers/promises";
import { notifyBots } from "../../delivery/bots";
import { sendPaymentToCiCi } from "../../delivery/cici";
import type { PaymentTransaction } from "../../payments/transaction";
import { printMbHistory } from "./history";

// Existing MB transaction retrieval remains unchanged; configuration is injected.
export async function runMbWorker(deliveryConfig: MbGatewayJob, signal: AbortSignal): Promise<void> {
const { username, password, accountNumber: receiverAccount } = deliveryConfig;
if (deliveryConfig.botConfigError) console.error("Thông báo bot: " + deliveryConfig.botConfigError);
const mb = new MB({ username, password });
const CHECK_INTERVAL = deliveryConfig.intervalMs;
const TIME_ZONE = "Asia/Ho_Chi_Minh";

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
            if (deliveryConfig.webhook && await sendPaymentToCiCi(payment, deliveryConfig.webhook)) recorded++;
        }
        console.log(`📊 Giao dịch tiền vào: ${sent} | Server xác nhận đã ghi nhận/đối soát: ${recorded}`);
        if (deliveryConfig.bots) await notifyBots(paymentsForBots, deliveryConfig.bots);
    } catch {
        console.error("❌ Lỗi vòng kiểm tra MB; sẽ thử lại vòng sau.");
    }
}

async function loop(): Promise<void> {
    console.log("🏦 CICI MB PAYMENT SERVICE | Chống trùng: CiCi Billing Database");
    console.log(`Tài khoản nhận: ****${receiverAccount.slice(-4)} | Truy vấn trực tiếp`);
    // Không chạy nhiều vòng chồng nhau. CiCi chịu trách nhiệm chống cộng tiền trùng.
    while (!signal.aborted) {
        await runOnce();
        if (!signal.aborted) await delay(CHECK_INTERVAL, undefined, { signal });
    }
}

await loop();
}
