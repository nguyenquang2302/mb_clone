import { normalizeMbPayment } from "../banks/mb/payment";
import { normalizeVcbPayment } from "../banks/vcb/payment";
import { loadMbHistoryOutputs, loadNamedHistoryGateway } from "../config/banks";
import { notifyBots } from "../delivery/bots";
import type { PaymentBank, PaymentTransaction } from "../payments/transaction";
import { sendHistoryWebhook } from "../delivery/cici";
import { printHistory, readHistory } from "./preview-mb-history.cjs";

interface WorkerGateway {
    name: string;
    bank: PaymentBank;
}

async function processHistory(args: readonly string[], usage: string, worker?: WorkerGateway): Promise<void> {
    const [path, option, gatewayName, extra] = args;
    if ((worker && !path) || (option !== undefined && (option !== "--gateway" || !gatewayName || extra !== undefined))) {
        throw new Error(`Cách dùng: ${usage}`);
    }

    const selectedGateway = gatewayName ?? worker?.name;
    const outputs = selectedGateway ? loadNamedHistoryGateway(selectedGateway) :
        { ...loadMbHistoryOutputs(), bank: "MBBANK" as const, accountNumber: undefined };
    const { console: showConsole, webhook, bots, bank } = outputs;
    if (worker && bank !== worker.bank) {
        throw new Error(`Worker này cần gateway loại ${worker.bank}.`);
    }
    if (!showConsole && !webhook && !bots) {
        console.log("Tất cả đầu ra đều tắt. Bỏ qua xử lý giao dịch.");
        return;
    }
    if (!path) throw new Error(`Cách dùng: ${usage}`);

    const rows = readHistory(path, bank === "VCBBANK");
    const vcbPayments: PaymentTransaction[] = [];
    if (bank === "VCBBANK") {
        if (!outputs.accountNumber && rows.some(row => row.CD === "+" && row.account_receiver == null &&
            row.accountNumber == null && !Object.hasOwn(row, "gate"))) {
            throw new Error("File VCB gốc cần số tài khoản nhận. Cấu hình accountEnv của gateway VCB.");
        }
        for (const row of rows) {
            const payment = normalizeVcbPayment(row, outputs.accountNumber);
            if (payment) vcbPayments.push(payment);
        }
        if (showConsole) {
            const table = vcbPayments.map(payment => ({
                accountNumber: payment.recipientAccount,
                transactionDate: payment.sourceDate && new Date(payment.sourceDate).toLocaleString("vi-VN", {
                    timeZone: "Asia/Ho_Chi_Minh",
                }),
                creditAmount: payment.amountVnd,
                transactionDesc: payment.content,
                refNo: payment.transactionId,
            }));
            printHistory(table, "Giao dịch tiền vào VCB từ file JSON");
        }
    } else if (showConsole) {
        printHistory(rows);
    }
    if (!webhook && !bots) return;

    const payments = bank === "VCBBANK" ? vcbPayments : mbPayments(rows, bots ? undefined : webhook?.accountNumber);
    const paymentsForBots: PaymentTransaction[] = [];
    let sent = 0;
    let failed = 0;
    for (const payment of payments) {
        const sendToWebhook = webhook && (!webhook.accountNumber || webhook.accountNumber === payment.recipientAccount);
        if (bots) paymentsForBots.push(payment);
        if (sendToWebhook) {
            if (await sendHistoryWebhook(payment, webhook)) sent++;
            else failed++;
        }
    }

    if (webhook) console.log(`Webhook đã nhận ${sent} giao dịch. Gửi lỗi: ${failed}.`);
    const botsSent = !bots || await notifyBots(paymentsForBots, bots);
    if (failed > 0 || !botsSent) process.exitCode = 1;
}

function* mbPayments(rows: readonly Record<string, unknown>[], accountFilter?: string) {
    for (const row of rows) {
        const accountNumber = typeof row.accountNumber === "string" ? row.accountNumber : "";
        if (accountFilter && accountFilter !== accountNumber) continue;
        const payment = normalizeMbPayment({
            accountNumber,
            transactionDate: typeof row.transactionDate === "string" ? row.transactionDate : null,
            creditAmount: row.creditAmount,
            transactionDesc: row.transactionDesc,
            refNo: row.refNo,
        });
        if (payment) yield payment;
    }
}

export async function runHistory(args: readonly string[], usage: string, worker?: WorkerGateway): Promise<void> {
    try {
        await processHistory(args, usage, worker);
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xử lý được lịch sử giao dịch.");
        process.exitCode = 1;
    }
}

if (require.main === module) {
    void runHistory(process.argv.slice(2), 'npm run process:mb -- "đường dẫn file JSON" [--gateway tên-gateway]');
}
