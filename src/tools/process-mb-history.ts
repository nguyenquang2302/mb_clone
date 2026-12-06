import { normalizeMbPayment } from "../banks/mb/payment";
import { loadMbHistoryOutputs } from "../config/banks";
import { notifyBots } from "../delivery/bots";
import type { PaymentTransaction } from "../payments/transaction";
import { sendMbHistoryWebhook } from "../delivery/cici";
import { printHistory, readHistory } from "./preview-mb-history.cjs";

async function processHistory(args: readonly string[], usage: string): Promise<void> {
    const outputs = loadMbHistoryOutputs();
    if (!outputs.console && !outputs.webhook && !outputs.bots) {
        console.log("Tất cả đầu ra đều tắt. Bỏ qua xử lý giao dịch.");
        return;
    }

    const [path, extra] = args;
    if (!path || extra !== undefined) {
        throw new Error(`Cách dùng: ${usage}`);
    }
    const rows = readHistory(path);
    if (outputs.console) printHistory(rows);
    const { webhook, bots } = outputs;
    if (!webhook && !bots) return;

    const paymentsForBots: PaymentTransaction[] = [];
    let sent = 0;
    let failed = 0;
    for (const row of rows) {
        const accountNumber = typeof row.accountNumber === "string" ? row.accountNumber : "";
        const sendToWebhook = webhook && (!webhook.accountNumber || webhook.accountNumber === accountNumber);
        if (!sendToWebhook && !bots) continue;

        const payment = normalizeMbPayment({
            accountNumber,
            transactionDate: typeof row.transactionDate === "string" ? row.transactionDate : null,
            creditAmount: row.creditAmount,
            transactionDesc: row.transactionDesc,
            refNo: row.refNo,
        });
        if (!payment) continue;
        if (bots) paymentsForBots.push(payment);
        if (sendToWebhook) {
            if (await sendMbHistoryWebhook(payment, webhook)) sent++;
            else failed++;
        }
    }

    if (webhook) console.log(`Webhook đã nhận ${sent} giao dịch. Gửi lỗi: ${failed}.`);
    const botsSent = !bots || await notifyBots(paymentsForBots, bots);
    if (failed > 0 || !botsSent) process.exitCode = 1;
}

export async function runHistory(args: readonly string[], usage: string): Promise<void> {
    try {
        await processHistory(args, usage);
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xử lý được lịch sử MB.");
        process.exitCode = 1;
    }
}

if (require.main === module) {
    void runHistory(process.argv.slice(2), 'npm run process:mb -- "đường dẫn file JSON"');
}
