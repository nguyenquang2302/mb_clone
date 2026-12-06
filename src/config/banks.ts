import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

export interface MbDeliveryConfig {
    accountNumber: string;
    endpoint: URL;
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

export function loadMbDeliveryConfig(env: NodeJS.ProcessEnv = process.env,
    workingDirectory = process.cwd()): MbDeliveryConfig | null {
    const configuredPath = env.CICI_BANK_CONFIG_PATH?.trim();
    const path = resolve(workingDirectory, configuredPath || "config/banks.yml");
    let yaml: string;
    try {
        yaml = readFileSync(path, "utf8");
    } catch (error) {
        if (!configuredPath && (error as NodeJS.ErrnoException).code === "ENOENT") {
            return resolveDelivery(env, legacy.accountEnv, legacy.urlEnv, legacy.tokenEnv);
        }
        throw new Error("Không đọc được cấu hình ngân hàng. Kiểm tra CICI_BANK_CONFIG_PATH hoặc config/banks.yml.");
    }

    let config: unknown;
    try {
        config = parse(yaml);
    } catch {
        throw new Error("Cấu hình ngân hàng có cú pháp YAML không hợp lệ.");
    }
    if (!record(config) || !record(config.gateways)) {
        throw new Error("Cấu hình ngân hàng cần khối gateways.");
    }

    const gateways = Object.entries(config.gateways).map(([name, gateway]) => {
        if (!record(gateway) || typeof gateway.type !== "string" || typeof gateway.enabled !== "boolean") {
            throw new Error(`Gateway ${name} cần type và enabled hợp lệ.`);
        }
        return { name, gateway };
    });
    const enabled = gateways.filter(({ gateway }) => gateway.enabled === true);
    if (enabled.length === 0) return null;
    if (enabled.length !== 1 || enabled[0].gateway.type !== "MBBANK") {
        throw new Error("Worker phiên bản này hỗ trợ một gateway MBBANK đang bật.");
    }

    const { name, gateway } = enabled[0];
    if (!record(config.webhooks) || typeof gateway.webhook !== "string" ||
        !Object.hasOwn(config.webhooks, gateway.webhook)) {
        throw new Error(`Gateway ${name} cần trỏ tới một mục trong webhooks.`);
    }
    const webhook = config.webhooks[gateway.webhook];
    if (!record(webhook)) throw new Error(`Webhook của gateway ${name} không hợp lệ.`);
    return resolveDelivery(env, gateway.accountEnv, webhook.urlEnv, webhook.tokenEnv);
}
