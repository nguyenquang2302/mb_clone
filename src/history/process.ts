import { getMbCreditPayments, printMbHistory } from "../banks/mb/history";
import { getTransactionsHistory, printVcbHistory } from "../banks/vcb/history";
import { deliveryReceiptsPath, loadMbHistoryOutputs, loadNamedHistoryGateway } from "../config/banks";
import { notifyBots } from "../delivery/bots";
import type { PaymentBank, PaymentTransaction } from "../payments/transaction";
import { sendHistoryWebhooks } from "../delivery/cici";
import { readHistory } from "./records.cjs";

interface WorkerGateway {
    name: string;
    bank: PaymentBank;
}

export function prepareHistory(args: readonly string[], usage: string, worker?: WorkerGateway) {
    const [path, option, gatewayName, extra] = args;
    if ((worker && !path) || (option !== undefined && (option !== "--gateway" || !gatewayName || extra !== undefined))) {
        throw new Error(`Cách dùng: ${usage}`);
    }

    const selectedGateway = gatewayName ?? worker?.name;
    const outputs = selectedGateway ? loadNamedHistoryGateway(selectedGateway) :
        { ...loadMbHistoryOutputs(), bank: "MBBANK" as const, accountNumber: undefined };
    if (worker && outputs.bank !== worker.bank) {
        throw new Error(`Worker này cần gateway loại ${worker.bank}.`);
    }
    if (!outputs.console && !outputs.webhook && !outputs.bots) {
        console.log("Tất cả đầu ra đều tắt. Bỏ qua xử lý giao dịch.");
        return;
    }
    if (!path) throw new Error(`Cách dùng: ${usage}`);

    const webhookReceipts = worker && outputs.webhook
        ? outputs.bots?.receiptsPath ?? deliveryReceiptsPath() : undefined;
    return { path, outputs, webhookReceipts };
}

export type HistoryJob = NonNullable<ReturnType<typeof prepareHistory>>;

export async function processHistory({ path, outputs, webhookReceipts }: HistoryJob): Promise<boolean> {
    const { console: showConsole, webhook, bots, bank } = outputs;
    let payments: PaymentTransaction[];
    if (bank === "VCBBANK") {
        payments = getTransactionsHistory(path, outputs.accountNumber);
        if (showConsole) printVcbHistory(payments);
    } else {
        const rows = readHistory(path);
        if (showConsole) printMbHistory(rows);
        if (!webhook && !bots) return true;
        payments = [...getMbCreditPayments(rows, bots ? undefined : webhook?.accountNumber)];
    }

    const webhookSent = !webhook || await sendHistoryWebhooks(payments, webhook, webhookReceipts);
    const botsSent = !bots || await notifyBots(payments, bots);
    return webhookSent && botsSent;
}

export async function runHistory(args: readonly string[], usage: string): Promise<void> {
    try {
        const job = prepareHistory(args, usage);
        if (job && !await processHistory(job)) process.exitCode = 1;
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xử lý được lịch sử giao dịch.");
        process.exitCode = 1;
    }
}
