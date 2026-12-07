import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import type { BotDeliveryConfig, DiscordTarget, TelegramTarget } from "../delivery/bots";
import type { PaymentBank } from "../payments/transaction";
import { loadPaymentEnvironment, projectDirectory } from "./environment";

export interface HistoryWebhookTarget {
    endpoint: URL;
    accountNumber?: string;
    token?: string;
}

export interface MbDeliveryConfig extends HistoryWebhookTarget {
    accountNumber: string;
    token: string;
}

const legacy = {
    accountEnv: "CICI_MB_ACCOUNT_NUMBER",
    urlEnv: "CICI_MB_PAYMENT_URL",
    tokenEnv: "CICI_MB_PAYMENT_TOKEN",
};

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEnv(env: NodeJS.ProcessEnv, key: unknown, field: string): string {
    if (typeof key !== "string" || !/^[A-Z_][A-Z0-9_]*$/.test(key)) {
        throw new Error(`${field} phải là tên biến môi trường hợp lệ.`);
    }
    const value = env[key]?.trim();
    if (!value) throw new Error(`Thiếu biến môi trường ${key}.`);
    return value;
}

function resolveDelivery(env: NodeJS.ProcessEnv, accountEnv: unknown, urlEnv: unknown,
    tokenEnv: unknown): MbDeliveryConfig {
    const accountNumber = readEnv(env, accountEnv, "accountEnv");
    if (!/^[0-9]{6,19}$/.test(accountNumber)) {
        throw new Error(`${accountEnv} phải có 6–19 chữ số.`);
    }

    const url = readEnv(env, urlEnv, "urlEnv");
    let endpoint: URL;
    try {
        endpoint = new URL(url);
    } catch {
        throw new Error(`${urlEnv} phải là URL hợp lệ.`);
    }
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
    if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopback)) {
        throw new Error("CiCi Billing yêu cầu HTTPS hoặc HTTP loopback cùng máy Server.");
    }
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
        endpoint.pathname !== "/api/mb/payment") {
        throw new Error(`${urlEnv} phải trỏ đúng tới /api/mb/payment.`);
    }

    const token = readEnv(env, tokenEnv, "tokenEnv");
    if (token.length < 32 || /[\r\n]/.test(token)) {
        throw new Error(`${tokenEnv} phải có ít nhất 32 ký tự và không xuống dòng.`);
    }
    return { accountNumber, endpoint, token };
}

function readBankConfiguration(env: NodeJS.ProcessEnv, workingDirectory: string): Record<string, unknown> | undefined {
    const explicit = env.CICI_BANK_CONFIG_PATH?.trim();
    const files = explicit ? [resolve(workingDirectory, explicit)] : new Set([
        resolve(workingDirectory, "config/banks.yml"), resolve(projectDirectory, "config/banks.yml"),
    ]);
    for (const path of files) {
        let yaml: string;
        try {
            yaml = readFileSync(path, "utf8");
        } catch (error) {
            if (!explicit && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
            throw new Error("Không đọc được cấu hình ngân hàng. Kiểm tra CICI_BANK_CONFIG_PATH hoặc config/banks.yml.");
        }

        let config: unknown;
        try {
            config = parse(yaml);
        } catch {
            throw new Error("Cấu hình ngân hàng có cú pháp YAML không hợp lệ.");
        }
        if (!record(config)) throw new Error("Cấu hình ngân hàng phải là một đối tượng YAML.");
        return config;
    }
}

type OutputFlags = { console: boolean; webhook: boolean; telegram: boolean; discord: boolean };

const historyDefaults: OutputFlags = { console: true, webhook: false, telegram: false, discord: false };

function readOutputs(outputs: unknown, defaults: OutputFlags): OutputFlags {
    if (outputs === undefined) return defaults;
    if (!record(outputs)) throw new Error("outputs phải là một đối tượng YAML.");

    const flags = { ...defaults };
    for (const name of ["console", "webhook", "telegram", "discord"] as const) {
        const value = outputs[name];
        if (value === undefined) continue;
        if (typeof value !== "boolean") throw new Error(`outputs.${name} dùng true hoặc false.`);
        flags[name] = value;
    }
    return flags;
}

function activeMbGateway(config: Record<string, unknown>) {
    if (!record(config.gateways)) throw new Error("Cấu hình ngân hàng cần khối gateways.");
    const gateways = Object.entries(config.gateways).map(([name, gateway]) => {
        if (!record(gateway) || typeof gateway.type !== "string" || typeof gateway.enabled !== "boolean") {
            throw new Error(`Gateway ${name} cần type và enabled hợp lệ.`);
        }
        return gateway;
    });
    const enabled = gateways.filter(gateway => gateway.enabled === true && gateway.type === "MBBANK");
    if (enabled.length === 0) return null;
    if (enabled.length !== 1) {
        throw new Error("Worker phiên bản này hỗ trợ một gateway MBBANK đang bật.");
    }

    return enabled[0];
}

function namedTarget(group: unknown, alias: unknown, field: string): Record<string, unknown> {
    if (!record(group) || typeof alias !== "string" || !Object.hasOwn(group, alias)) {
        throw new Error(`Kiểm tra tên đầu nhận đã chọn trong ${field}.`);
    }
    const target = group[alias];
    if (!record(target)) throw new Error(`Cấu hình đầu nhận trong ${field} không hợp lệ.`);
    return target;
}

interface MbWorkerConfig extends MbDeliveryConfig {
    showConsole: boolean;
    bots?: BotDeliveryConfig;
    botConfigError?: string;
}

export function loadMbDeliveryConfig(env?: NodeJS.ProcessEnv, workingDirectory = process.cwd()): MbWorkerConfig | null {
    const variables = env ?? loadPaymentEnvironment(workingDirectory);
    const config = readBankConfiguration(variables, workingDirectory);
    const outputs = readOutputs(config?.outputs, { ...historyDefaults, console: false, webhook: true });
    if (!outputs.webhook) return null;

    if (!config) {
        return {
            ...resolveDelivery(variables, legacy.accountEnv, legacy.urlEnv, legacy.tokenEnv),
            showConsole: outputs.console,
        };
    }
    const gateway = activeMbGateway(config);
    if (!gateway) return null;

    const webhook = namedTarget(config.webhooks, gateway.webhook, "webhooks");
    const delivery = {
        ...resolveDelivery(variables, gateway.accountEnv, webhook.urlEnv, webhook.tokenEnv),
        showConsole: outputs.console,
    };
    try {
        const flags = readOutputs(gateway.outputs, outputs);
        return { ...delivery, bots: botTargets(variables, workingDirectory, config, gateway, flags) };
    } catch (error) {
        // Optional notifications must not prevent the worker from settling payments.
        return { ...delivery, botConfigError: error instanceof Error ? error.message : "Cấu hình bot không hợp lệ." };
    }
}

function historyAccount(env: NodeJS.ProcessEnv, gateway: Record<string, unknown>): string | undefined {
    if (gateway.accountEnv === undefined) return;
    const account = readEnv(env, gateway.accountEnv, "accountEnv");
    if (!/^[0-9]{6,19}$/.test(account)) throw new Error("Số tài khoản cấu hình cần có 6–19 chữ số.");
    return account;
}

function historyWebhook(env: NodeJS.ProcessEnv, webhook: Record<string, unknown>,
    accountNumber?: string): HistoryWebhookTarget {
    const url = typeof webhook.url === "string" && webhook.url.trim()
        ? webhook.url.trim() : readEnv(env, webhook.urlEnv, "urlEnv");
    let endpoint: URL;
    try {
        endpoint = new URL(url);
    } catch {
        throw new Error("URL webhook không hợp lệ.");
    }
    if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
        throw new Error("URL webhook cần dùng HTTP hoặc HTTPS và không chứa thông tin đăng nhập.");
    }

    const token = webhook.tokenEnv === undefined ? undefined : readEnv(env, webhook.tokenEnv, "tokenEnv");
    if (token !== undefined && /[\r\n]/.test(token)) throw new Error("Token webhook không được xuống dòng.");
    return { endpoint, accountNumber, token };
}

function telegramTarget(env: NodeJS.ProcessEnv, target: Record<string, unknown>): TelegramTarget {
    const token = readEnv(env, target.tokenEnv, "telegram.tokenEnv");
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error("Token Telegram không hợp lệ.");
    const chatId = readEnv(env, target.chatIdEnv, "telegram.chatIdEnv");
    if (!/^-?\d{1,20}$/.test(chatId)) throw new Error("Chat ID Telegram phải là ID dạng số.");
    return { token, chatId };
}

function discordTarget(env: NodeJS.ProcessEnv, target: Record<string, unknown>): DiscordTarget {
    const token = readEnv(env, target.tokenEnv, "discord.tokenEnv");
    if (!/^[A-Za-z0-9._-]+$/.test(token)) throw new Error("Token Discord không hợp lệ.");
    const channelId = readEnv(env, target.channelIdEnv, "discord.channelIdEnv");
    if (!/^\d{1,20}$/.test(channelId)) throw new Error("Channel ID Discord phải là ID dạng số.");
    return { token, channelId };
}

export function deliveryReceiptsPath(workingDirectory = process.cwd(),
    env = loadPaymentEnvironment(workingDirectory)): string {
    const defaultPath = resolve(projectDirectory, ".bot-deliveries", "receipts.log");
    return resolve(workingDirectory, env.CICI_BOT_RECEIPTS_PATH?.trim() || defaultPath);
}

function botTargets(env: NodeJS.ProcessEnv, workingDirectory: string, config: Record<string, unknown>,
    gateway: Record<string, unknown>, flags: OutputFlags): BotDeliveryConfig | undefined {
    if (!flags.telegram && !flags.discord) return;

    return {
        receiptsPath: deliveryReceiptsPath(workingDirectory, env),
        ...(flags.telegram ? { telegram: telegramTarget(env, namedTarget(config.bots, gateway.telegram, "bots")) } : {}),
        ...(flags.discord ? { discord: discordTarget(env, namedTarget(config.bots, gateway.discord, "bots")) } : {}),
    };
}

interface HistoryOutputs {
    console: boolean;
    webhook?: HistoryWebhookTarget;
    bots?: BotDeliveryConfig;
}

export function loadMbHistoryOutputs(workingDirectory = process.cwd(),
    variables = loadPaymentEnvironment(workingDirectory)): HistoryOutputs {
    const config = readBankConfiguration(variables, workingDirectory);
    const defaults = readOutputs(config?.outputs, historyDefaults);
    if (!config) return { console: defaults.console };

    const hasGatewayOverrides = record(config.gateways) && Object.values(config.gateways).some(
        gateway => record(gateway) && gateway.enabled === true && gateway.outputs !== undefined,
    );
    if (!hasGatewayOverrides && !defaults.webhook && !defaults.telegram && !defaults.discord) {
        return { console: defaults.console };
    }

    const gateway = activeMbGateway(config);
    if (!gateway) return { console: defaults.console };
    return resolveHistoryOutputs(variables, workingDirectory, config, gateway, defaults);
}

function resolveHistoryOutputs(env: NodeJS.ProcessEnv, workingDirectory: string, config: Record<string, unknown>,
    gateway: Record<string, unknown>, defaults: OutputFlags, accountNumber?: string): HistoryOutputs {
    const flags = readOutputs(gateway.outputs, defaults);
    const outputs: HistoryOutputs = { console: flags.console };
    if (flags.webhook) {
        outputs.webhook = historyWebhook(env, namedTarget(config.webhooks, gateway.webhook, "webhooks"),
            accountNumber ?? historyAccount(env, gateway));
    }
    const bots = botTargets(env, workingDirectory, config, gateway, flags);
    if (bots) outputs.bots = bots;
    return outputs;
}

export function loadNamedHistoryGateway(name: string, workingDirectory = process.cwd(),
    variables = loadPaymentEnvironment(workingDirectory)): HistoryOutputs & { bank: PaymentBank; accountNumber?: string } {
    const config = readBankConfiguration(variables, workingDirectory);
    if (!config) throw new Error("--gateway cần file cấu hình config/banks.yml.");
    const gateway = namedTarget(config.gateways, name, "gateways");
    if (gateway.enabled !== true) throw new Error(`Gateway ${name} đang tắt.`);
    const bank = gateway.type;
    if (bank !== "MBBANK" && bank !== "VCBBANK") {
        throw new Error("Đọc lịch sử từ file hỗ trợ MBBANK và VCBBANK.");
    }

    const defaults = readOutputs(config.outputs, historyDefaults);
    const outputs = resolveHistoryOutputs(variables, workingDirectory, config, gateway, defaults);
    const active = outputs.console || outputs.webhook || outputs.bots;
    const accountNumber = bank === "VCBBANK" && active
        ? outputs.webhook?.accountNumber ?? historyAccount(variables, gateway) : undefined;
    return { ...outputs, bank, accountNumber };
}


// A single immutable startup plan. Workers receive their resolved settings;
// they never read YAML or environment variables themselves.
export interface BaseGatewayJob {
    name: string;
    bank: PaymentBank;
    accountNumber?: string;
    intervalMs: number;
    showConsole: boolean;
    webhook?: HistoryWebhookTarget;
    bots?: BotDeliveryConfig;
    botConfigError?: string;
}

export interface MbGatewayJob extends BaseGatewayJob {
    bank: "MBBANK";
    accountNumber: string;
    username: string;
    password: string;
    webhook?: MbDeliveryConfig;
}

export interface VcbGatewayJob extends BaseGatewayJob {
    bank: "VCBBANK";
    source: "file";
    path: string;
    webhookReceipts?: string;
}

// Compatibility alias for existing file-based entrypoints.
export type VcbFileGatewayJob = VcbGatewayJob;

export type GatewayJob = MbGatewayJob | VcbFileGatewayJob;
export interface GatewayPlan {
    jobs: GatewayJob[];
    errors: { name: string; message: string }[];
}

function gatewayInterval(value: unknown): number {
    if (value === undefined) return 60_000;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 86400) {
        throw new Error("intervalSec phải là số nguyên từ 1 đến 86400.");
    }
    return value * 1000;
}

function mbGatewayJob(name: string, gateway: Record<string, unknown>, config: Record<string, unknown> | undefined,
    variables: NodeJS.ProcessEnv, workingDirectory: string, flags: OutputFlags): MbGatewayJob {
    const accountNumber = historyAccount(variables, gateway);
    if (!accountNumber) throw new Error("Thiếu accountEnv.");
    const target = flags.webhook && config ? namedTarget(config.webhooks, gateway.webhook, "webhooks") : legacy;
    const webhook = flags.webhook ? resolveDelivery(variables, gateway.accountEnv, target.urlEnv, target.tokenEnv) : undefined;
    const userKey = gateway.usernameEnv ?? "MB_USERNAME";
    const passwordKey = gateway.passwordEnv ?? "MB_PASSWORD";
    const username = readEnv(variables, userKey, "usernameEnv");
    readEnv(variables, passwordKey, "passwordEnv");
    const password = variables[passwordKey as string]!;
    const job: MbGatewayJob = {
        name, bank: "MBBANK", accountNumber, username, password,
        intervalMs: gatewayInterval(gateway.intervalSec), showConsole: flags.console, webhook,
    };
    if (config) {
        try { job.bots = botTargets(variables, workingDirectory, config, gateway, flags); }
        catch (error) {
            job.botConfigError = error instanceof Error ? error.message : "Cấu hình bot không hợp lệ.";
        }
    }
    return job;
}

export function loadGatewayPlan(workingDirectory = process.cwd(),
    variables = loadPaymentEnvironment(workingDirectory)): GatewayPlan {
    const config = readBankConfiguration(variables, workingDirectory);
    const jobs: GatewayJob[] = [];
    const errors: GatewayPlan["errors"] = [];
    if (!config) {
        try {
            jobs.push(mbGatewayJob("mb_bank_1", legacy, undefined, variables, workingDirectory,
                { ...historyDefaults, console: false, webhook: true }));
        } catch (error) {
            errors.push({ name: "mb_bank_1", message: error instanceof Error ? error.message : "Cấu hình không hợp lệ." });
        }
        return { jobs, errors };
    }
    if (!record(config.gateways)) throw new Error("Cấu hình ngân hàng cần khối gateways.");
    const defaults = readOutputs(config.outputs, historyDefaults);
    const seen = new Set<string>();
    for (const [name, gateway] of Object.entries(config.gateways)) {
        try {
            if (!record(gateway) || typeof gateway.type !== "string" || typeof gateway.enabled !== "boolean") {
                throw new Error("Gateway cần type và enabled hợp lệ.");
            }
            if (!gateway.enabled) continue;
            const flags = readOutputs(gateway.outputs, defaults);
            if (!flags.console && !flags.webhook && !flags.telegram && !flags.discord) continue;
            let job: GatewayJob;
            if (gateway.type === "MBBANK") {
                job = mbGatewayJob(name, gateway, config, variables, workingDirectory, flags);
            } else if (gateway.type === "VCBBANK" && gateway.source === "file") {
                if (typeof gateway.historyPath !== "string" || !gateway.historyPath.trim()) {
                    throw new Error("VCB source: file cần historyPath.");
                }
                const accountNumber = historyAccount(variables, gateway);
                const outputs = resolveHistoryOutputs(variables, workingDirectory, config, gateway, defaults, accountNumber);
                job = {
                    name, bank: "VCBBANK", source: "file", path: resolve(workingDirectory, gateway.historyPath),
                    intervalMs: gatewayInterval(gateway.intervalSec),
                    accountNumber, showConsole: outputs.console, webhook: outputs.webhook, bots: outputs.bots,
                    webhookReceipts: outputs.webhook ? outputs.bots?.receiptsPath ?? deliveryReceiptsPath(workingDirectory, variables) : undefined,
                };
            } else {
                throw new Error("Chưa có worker được hỗ trợ cho type/source này.");
            }
            const account = job.accountNumber;
            const key = account ? job.bank + ":" + account : undefined;
            if (key && seen.has(key)) throw new Error("Tài khoản nhận đã được một gateway khác quản lý.");
            if (key) seen.add(key);
            jobs.push(job);
        } catch (error) {
            errors.push({ name, message: error instanceof Error ? error.message : "Cấu hình không hợp lệ." });
        }
    }
    return { jobs, errors };
}
