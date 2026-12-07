import { stat } from "node:fs/promises";
import type { VcbGatewayJob } from "../../config/banks";
import { sendHistoryWebhooks } from "../../delivery/cici";
import { runPaymentWorker } from "../worker";
import { getTransactionsHistory, printVcbHistory } from "./history";

// VCB uses the same worker lifecycle and output pipeline as MB.
// The supplied transaction-file adapter remains independent of bank authentication.
export async function runVcbWorker(job: VcbGatewayJob, signal: AbortSignal): Promise<void> {
    let lastCompleted: string | undefined;
    await runPaymentWorker(job, signal, {
        async read() {
            const file = await stat(job.path);
            if (!file.isFile()) throw new Error("Đường dẫn lịch sử VCB phải là file JSON.");
            const version = [file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs].join(":");
            if (version === lastCompleted) return;
            const payments = getTransactionsHistory(job.path, job.accountNumber);
            return {
                payments,
                preview: () => printVcbHistory(payments),
                complete: () => { lastCompleted = version; },
            };
        },
        async deliverWebhook(payments) {
            return !job.webhook || await sendHistoryWebhooks(payments, job.webhook, job.webhookReceipts);
        },
    });
}
