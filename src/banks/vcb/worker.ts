import { stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { prepareHistory, processHistory, type HistoryJob } from "../../tools/process-history";

const checkIntervalMs = 60_000;
const timeZone = "Asia/Ho_Chi_Minh";
const usage = 'npm run worker:vcb -- "đường dẫn file JSON" [--gateway tên-gateway] [--once]';

async function runOnce(job: HistoryJob, lastCompleted?: string): Promise<string | undefined> {
    try {
        const file = await stat(job.path);
        if (!file.isFile()) throw new Error("Đường dẫn lịch sử VCB phải trỏ tới file JSON.");
        const version = `${file.dev}:${file.ino}:${file.size}:${file.mtimeMs}:${file.ctimeMs}`;
        if (version === lastCompleted) return lastCompleted;

        console.log(`Kiểm tra file VCB lúc ${new Date().toLocaleString("vi-VN", { timeZone })}`);
        if (await processHistory(job)) return version;
        console.warn("Còn đầu ra VCB chưa hoàn tất. Sẽ thử lại ở vòng sau.");
    } catch (error) {
        const message = (error as NodeJS.ErrnoException).code === "ENOENT"
            ? "Đang chờ file lịch sử VCB."
            : error instanceof Error ? error.message : "Không xử lý được lịch sử VCB.";
        console.warn(`${message} Sẽ thử lại ở vòng sau.`);
    }
    return lastCompleted;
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
            lastCompleted = await runOnce(job, lastCompleted);
            await delay(checkIntervalMs, undefined, { signal: controller.signal });
        }
    } catch (error) {
        if (!controller.signal.aborted) throw error;
    } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
    }
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const once = args.at(-1) === "--once";
    const job = prepareHistory(once ? args.slice(0, -1) : args, usage, { name: "vcb_bank_1", bank: "VCBBANK" });
    if (!job) return;

    if (once) {
        if (!await processHistory(job)) process.exitCode = 1;
    } else {
        await loop(job);
    }
}

void main().catch(error => {
    console.error(error instanceof Error ? error.message : "Worker VCB dừng do lỗi.");
    process.exitCode = 1;
});
