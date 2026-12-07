import { stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import type { VcbFileGatewayJob } from "../../config/banks";
import { notifyBots } from "../../delivery/bots";
import { sendHistoryWebhooks } from "../../delivery/cici";
import { getTransactionsHistory, printVcbHistory } from "./history";

// Only consumes supplied transaction files; no bank login/network access.
export async function runVcbWorker(job: VcbFileGatewayJob, signal: AbortSignal): Promise<void> {
    let lastCompleted: string | undefined;
    while (!signal.aborted) {
        try {
            const file = await stat(job.path);
            if (!file.isFile()) throw new Error("Đường dẫn lịch sử VCB phải là file JSON.");
            const version = [file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs].join(":");
            if (version !== lastCompleted) {
                const transactions = getTransactionsHistory(job.path, job.outputs.accountNumber);
                const { console: showConsole, webhook, bots } = job.outputs;
                if (showConsole) printVcbHistory(transactions);
                const webhookSent = !webhook || await sendHistoryWebhooks(transactions, webhook, job.webhookReceipts);
                const botsSent = !bots || await notifyBots(transactions, bots);
                if (webhookSent && botsSent) lastCompleted = version;
            }
        } catch {
            console.warn("Không xử lý được file lịch sử VCB; sẽ thử lại vòng sau.");
        }
        if (!signal.aborted) await delay(job.intervalMs, undefined, { signal });
    }
}
