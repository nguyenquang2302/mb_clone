import { setTimeout as delay } from "node:timers/promises";
import type { BaseGatewayJob } from "../config/banks";
import { notifyBots } from "../delivery/bots";
import type { PaymentTransaction } from "../payments/transaction";

export interface PaymentBatch {
    payments: readonly PaymentTransaction[];
    preview?: () => void;
    complete?: () => void;
}

export interface PaymentSource {
    read(signal: AbortSignal): Promise<PaymentBatch | undefined>;
    deliverWebhook?: (payments: readonly PaymentTransaction[]) => Promise<boolean>;
}

export async function processPaymentBatch(job: BaseGatewayJob, source: PaymentSource,
    batch: PaymentBatch): Promise<boolean> {
    const payments = batch.payments.filter(payment =>
        payment.bank === job.bank &&
        (job.accountNumber === undefined || payment.recipientAccount === job.accountNumber) &&
        Number.isSafeInteger(payment.amountVnd) && payment.amountVnd > 0);
    if (job.showConsole) batch.preview?.();
    let webhookOk = true;
    if (job.webhook) {
        if (!source.deliverWebhook) throw new Error("Thiếu bộ gửi webhook.");
        webhookOk = await source.deliverWebhook(payments);
    }
    const botsOk = !job.bots || await notifyBots(payments, job.bots);
    const ok = webhookOk && botsOk;
    if (ok) batch.complete?.();
    return ok;
}

export async function runPaymentWorker(job: BaseGatewayJob, signal: AbortSignal,
    source: PaymentSource): Promise<void> {
    if (job.botConfigError) console.error("[" + job.name + "] Thông báo bot: " + job.botConfigError);
    console.log("[" + job.name + "] " + job.bank + " | " + job.intervalMs / 1000 + " giây");
    while (!signal.aborted) {
        try {
            const batch = await source.read(signal);
            if (!signal.aborted && batch) {
                await processPaymentBatch(job, source, batch);
            }
        } catch {
            if (!signal.aborted) console.error("[" + job.name + "] Lỗi vòng kiểm tra; sẽ thử lại vòng sau.");
        }
        if (!signal.aborted) {
            try { await delay(job.intervalMs, undefined, { signal }); }
            catch (error) { if (!signal.aborted) throw error; }
        }
    }
}
