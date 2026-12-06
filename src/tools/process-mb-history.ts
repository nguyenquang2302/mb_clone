import { normalizeMbPayment } from "../banks/mb/payment";
import { loadMbHistoryOutputs } from "../config/banks";
import { botReceiptKey, openBotReceipts } from "../delivery/bot-receipts";
import { sendDiscord, sendTelegram } from "../delivery/bots";
import type { PaymentTransaction } from "../payments/transaction";
import { sendMbHistoryWebhook } from "../delivery/cici";
import { printHistory, readHistory } from "./preview-mb-history.cjs";

interface Delivery {
    name: string;
    send(payment: PaymentTransaction): Promise<boolean>;
    accountNumber?: string;
    botDestination?: string;
}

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
    const deliveries: Delivery[] = [];
    const { webhook, bots } = outputs;
    if (webhook) deliveries.push({
        name: "Webhook",
        accountNumber: webhook.accountNumber,
        send: payment => sendMbHistoryWebhook(payment, webhook),
    });

    const telegram = bots?.telegram;
    if (telegram) deliveries.push({
        name: "Telegram",
        botDestination: telegram.chatId,
        send: payment => sendTelegram(payment, telegram),
    });

    const discord = bots?.discord;
    if (discord) deliveries.push({
        name: "Discord",
        botDestination: discord.channelId,
        send: payment => sendDiscord(payment, discord),
    });

    if (deliveries.length === 0) return;
    const totals = deliveries.map(delivery => ({ ...delivery, sent: 0, failed: 0, skipped: 0 }));
    const receipts = bots ? openBotReceipts(bots.receiptsPath) : undefined;
    try {
        for (const row of rows) {
            const payment = normalizeMbPayment({
                accountNumber: typeof row.accountNumber === "string" ? row.accountNumber : "",
                transactionDate: typeof row.transactionDate === "string" ? row.transactionDate : null,
                creditAmount: row.creditAmount,
                transactionDesc: row.transactionDesc,
                refNo: row.refNo,
            });
            if (!payment) continue;

            for (const delivery of totals) {
                if (delivery.accountNumber && delivery.accountNumber !== payment.recipientAccount) continue;
                const key = delivery.botDestination
                    ? botReceiptKey(delivery.name, delivery.botDestination, payment) : undefined;
                if (key && receipts?.has(key)) {
                    delivery.skipped++;
                    continue;
                }
                if (await delivery.send(payment)) {
                    if (key) receipts?.record(key);
                    delivery.sent++;
                } else {
                    delivery.failed++;
                }
            }
        }
    } finally {
        receipts?.close();
    }

    for (const delivery of totals) {
        const skipped = delivery.skipped ? ` Bỏ qua ${delivery.skipped} giao dịch đã báo.` : "";
        console.log(`${delivery.name} đã nhận ${delivery.sent} giao dịch. Gửi lỗi: ${delivery.failed}.${skipped}`);
        if (delivery.failed > 0) process.exitCode = 1;
    }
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
