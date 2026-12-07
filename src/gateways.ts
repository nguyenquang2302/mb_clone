import { loadGatewayPlan, type GatewayJob, type GatewayPlan } from "./config/banks";
import type { PaymentBank } from "./payments/transaction";

export type GatewayRunner = (job: GatewayJob, signal: AbortSignal) => Promise<void>;

async function defaultRunner(job: GatewayJob, signal: AbortSignal): Promise<void> {
    if (job.bank === "MBBANK") {
        const { runMbWorker } = await import("./banks/mb/worker");
        await runMbWorker(job, signal);
    } else {
        const { runVcbWorker } = await import("./banks/vcb/worker");
        await runVcbWorker(job, signal);
    }
}

export async function runGatewayPlan(plan: GatewayPlan, signal: AbortSignal,
    runner: GatewayRunner = defaultRunner): Promise<void> {
    for (const error of plan.errors) console.error("[" + error.name + "] " + error.message);
    await Promise.all(plan.jobs.map(async job => {
        try {
            if (signal.aborted) return;
            console.log("[" + job.name + "] Bắt đầu " + job.bank);
            await runner(job, signal);
        } catch {
            if (!signal.aborted) console.error("[" + job.name + "] Worker dừng do lỗi; các gateway khác vẫn chạy.");
        }
    }));
}

export async function startGateways(bank?: PaymentBank): Promise<void> {
    const plan = loadGatewayPlan();
    if (bank) plan.jobs = plan.jobs.filter(job => job.bank === bank);
    if (!plan.jobs.length) {
        for (const error of plan.errors) console.error("[" + error.name + "] " + error.message);
        console.log("Không có gateway được hỗ trợ đang bật.");
        if (plan.errors.length) process.exitCode = 1;
        return;
    }
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try { await runGatewayPlan(plan, controller.signal); }
    finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
    }
}

export function launchGateways(bank?: PaymentBank): void {
    void startGateways(bank).catch(() => {
        console.error("Không khởi động được bộ điều phối gateway. Kiểm tra cấu hình.");
        process.exitCode = 1;
    });
}

export function checkGateways(): void {
    try {
        const plan = loadGatewayPlan();
        for (const job of plan.jobs) {
            console.log("[" + job.name + "] " + job.bank + " | " + (job.intervalMs / 1000) + " giây");
        }
        for (const error of plan.errors) console.error("[" + error.name + "] " + error.message);
        console.log("Gateway hợp lệ: " + plan.jobs.length + " | Lỗi cấu hình: " + plan.errors.length);
        if (plan.errors.length) process.exitCode = 1;
    } catch {
        console.error("Không đọc được cấu hình gateway.");
        process.exitCode = 1;
    }
}
