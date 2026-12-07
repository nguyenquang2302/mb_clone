import MB from "./MB";
import { normalizeMbPayment, type MbTransaction } from "./payment";
import type { MbGatewayJob } from "../../config/banks";
import { runPaymentWorker } from "../worker";
import { sendPaymentToCiCi } from "../../delivery/cici";
import { printMbHistory } from "./history";

// Existing MB transaction retrieval remains unchanged; configuration is injected.
export async function runMbWorker(deliveryConfig: MbGatewayJob, signal: AbortSignal): Promise<void> {
const { username, password, accountNumber: receiverAccount } = deliveryConfig;
const mb = new MB({ username, password });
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

await runPaymentWorker(deliveryConfig, signal, {
    async read() {
        console.log(`\n🔍 Kiểm tra MB: ${new Date().toLocaleString("vi-VN", { timeZone: TIME_ZONE })}`);
        const transactions = await getTodayTransactions();
        const payments = transactions.flatMap(tx => {
            const amount = Number(tx.creditAmount ?? 0);
            if (!Number.isFinite(amount) || amount <= 0) return [];
            const payment = normalizeMbPayment(tx);
            return payment ? [payment] : [];
        });
        return { payments, preview: () => printMbHistory(transactions, "Lịch sử MB hôm nay") };
    },
    async deliverWebhook(payments) {
        const webhook = deliveryConfig.webhook;
        if (!webhook) return true;
        let recorded = 0;
        for (const payment of payments) {
            if (await sendPaymentToCiCi(payment, webhook)) recorded++;
        }
        console.log(`📊 Giao dịch tiền vào hợp lệ: ${payments.length} | Server xác nhận: ${recorded}`);
        return recorded === payments.length;
    },
});
}
