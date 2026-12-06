import { stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { notifyBots } from "../../delivery/bots";
import { sendHistoryWebhooks } from "../../delivery/cici";
import { prepareHistory, type HistoryJob } from "../../tools/process-history";
import { getTransactionsHistory, printVcbHistory } from "./history";

const checkIntervalMs = 60_000;
const timeZone = "Asia/Ho_Chi_Minh";
const usage = 'npm run worker:vcb -- "đường dẫn file JSON" [--gateway tên-gateway] [--once]';

function sleep(signal: AbortSignal): Promise<void> {
    return delay(checkIntervalMs, undefined, { signal });
}

async function getFileVersion(path: string): Promise<string> {
    const file = await stat(path);
    if (!file.isFile()) throw new Error("Đường dẫn lịch sử VCB phải trỏ tới file JSON.");
    return `${file.dev}:${file.ino}:${file.size}:${file.mtimeMs}:${file.ctimeMs}`;
}

async function getTransactions(job: HistoryJob, lastCompleted?: string) {
    const version = await getFileVersion(job.path);
    if (version === lastCompleted) return;
    return { version, transactions: getTransactionsHistory(job.path, job.outputs.accountNumber) };
}

async function runOnce(job: HistoryJob, lastCompleted?: string): Promise<string | undefined> {
    const snapshot = await getTransactions(job, lastCompleted);
    if (!snapshot) return lastCompleted;

    console.log(`Kiểm tra file VCB lúc ${new Date().toLocaleString("vi-VN", { timeZone })}`);
    const { version, transactions } = snapshot;
    const { console: showConsole, webhook, bots } = job.outputs;
    if (showConsole) printVcbHistory(transactions);

    const webhookSent = !webhook || await sendHistoryWebhooks(transactions, webhook, job.webhookReceipts);
    const botsSent = !bots || await notifyBots(transactions, bots);
    return webhookSent && botsSent ? version : undefined;
}

async function loop(job: HistoryJob): Promise<void> {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);

    console.log("Worker VCB đang kiểm tra file lịch sử mỗi 60 giây.");
    let lastCompleted: string | undefined;
    try {
        while (!controller.signal.aborted) {
            try {
                const completed = await runOnce(job, lastCompleted);
                if (completed) lastCompleted = completed;
                else console.warn("Còn đầu ra VCB chưa hoàn tất. Sẽ thử lại ở vòng sau.");
            } catch (error) {
                const message = (error as NodeJS.ErrnoException).code === "ENOENT"
                    ? "Đang chờ file lịch sử VCB."
                    : error instanceof Error ? error.message : "Không xử lý được lịch sử VCB.";
                console.warn(`${message} Sẽ thử lại ở vòng sau.`);
            }
            await sleep(controller.signal);
        }
    } catch (error) {
        if (!controller.signal.aborted) throw error;
    } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
    }
}

void (async () => {
    const args = process.argv.slice(2);
    const once = args.at(-1) === "--once";
    const job = prepareHistory(once ? args.slice(0, -1) : args, usage, { name: "vcb_bank_1", bank: "VCBBANK" });
    if (!job) return;

    if (once) {
        if (!await runOnce(job)) process.exitCode = 1;
    } else {
        await loop(job);
    }
})().catch(error => {
    console.error(error instanceof Error ? error.message : "Worker VCB dừng do lỗi.");
    process.exitCode = 1;
});
