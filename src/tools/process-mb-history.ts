import { normalizeMbPayment } from "../banks/mb/payment";
import { loadMbHistoryOutputs } from "../config/banks";
import { sendMbHistoryWebhook } from "../delivery/cici";
import { printHistory, readHistory } from "./preview-mb-history.cjs";

async function processHistory(): Promise<void> {
    const outputs = loadMbHistoryOutputs();
    if (!outputs.console && !outputs.webhook) {
        console.log("Console và webhook đều tắt. Bỏ qua xử lý giao dịch.");
        return;
    }

    const [path, extra] = process.argv.slice(2);
    if (!path || extra !== undefined) {
        throw new Error('Cách dùng: npm run process:mb -- "đường dẫn file JSON"');
    }
    const rows = readHistory(path);
    if (outputs.console) printHistory(rows);
    if (!outputs.webhook) return;

    let sent = 0;
    let failed = 0;
    for (const row of rows) {
        const account = typeof row.accountNumber === "string" ? row.accountNumber : "";
        if (outputs.webhook.accountNumber && account !== outputs.webhook.accountNumber) continue;
        const payment = normalizeMbPayment({
            accountNumber: account,
            transactionDate: typeof row.transactionDate === "string" ? row.transactionDate : null,
            creditAmount: row.creditAmount,
            transactionDesc: row.transactionDesc,
            refNo: row.refNo,
        });
        if (!payment) continue;
        if (await sendMbHistoryWebhook(payment, outputs.webhook)) sent++;
        else failed++;
    }
    console.log(`Webhook đã nhận ${sent} giao dịch. Gửi lỗi: ${failed}.`);
    if (failed > 0) process.exitCode = 1;
}

processHistory().catch(error => {
    console.error(error instanceof Error ? error.message : "Không xử lý được lịch sử MB.");
    process.exitCode = 1;
});
