import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { loadPaymentEnvironment, projectDirectory } from "./environment";

export interface MbWebhookTarget {
    endpoint: URL;
    accountNumber?: string;
    token?: string;
}

export interface MbDeliveryConfig extends MbWebhookTarget {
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

function readOutputs(config: Record<string, unknown> | undefined, defaults: { console: boolean; webhook: boolean }) {
    const outputs = config?.outputs;
    if (outputs === undefined) return defaults;
    if (!record(outputs) ||
        (outputs.console !== undefined && typeof outputs.console !== "boolean") ||
        (outputs.webhook !== undefined && typeof outputs.webhook !== "boolean")) {
        throw new Error("outputs.console và outputs.webhook dùng true hoặc false.");
    }
    return { console: outputs.console ?? defaults.console, webhook: outputs.webhook ?? defaults.webhook };
}

function activeMbRoute(config: Record<string, unknown>) {
    if (!record(config.gateways)) throw new Error("Cấu hình ngân hàng cần khối gateways.");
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
    return { gateway, webhook };
}

export function loadMbDeliveryConfig(env?: NodeJS.ProcessEnv, workingDirectory = process.cwd()):
    (MbDeliveryConfig & { showConsole: boolean }) | null {
    const variables = env ?? loadPaymentEnvironment(workingDirectory);
    const config = readBankConfiguration(variables, workingDirectory);
    const outputs = readOutputs(config, { console: false, webhook: true });
    if (!outputs.webhook) return null;

    if (!config) {
        return {
            ...resolveDelivery(variables, legacy.accountEnv, legacy.urlEnv, legacy.tokenEnv),
            showConsole: outputs.console,
        };
    }
    const route = activeMbRoute(config);
    if (!route) return null;

    return {
        ...resolveDelivery(variables, route.gateway.accountEnv, route.webhook.urlEnv, route.webhook.tokenEnv),
        showConsole: outputs.console,
    };
}

export function loadMbHistoryOutputs(workingDirectory = process.cwd(),
    variables = loadPaymentEnvironment(workingDirectory)): { console: boolean; webhook?: MbWebhookTarget } {
    const config = readBankConfiguration(variables, workingDirectory);
    const outputs = readOutputs(config, { console: true, webhook: false });
    if (!outputs.webhook || !config) return { console: outputs.console };
    const route = activeMbRoute(config);
    if (route === null) return { console: outputs.console };

    const { gateway, webhook } = route;
    const url = typeof webhook.url === "string" && webhook.url.trim()
        ? webhook.url.trim() : readEnv(variables, webhook.urlEnv, "urlEnv");
    let endpoint: URL;
    try {
        endpoint = new URL(url);
    } catch {
        throw new Error("URL webhook không hợp lệ.");
    }
    if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
        throw new Error("URL webhook cần dùng HTTP hoặc HTTPS và không chứa thông tin đăng nhập.");
    }

    const accountNumber = gateway.accountEnv === undefined ? undefined :
        readEnv(variables, gateway.accountEnv, "accountEnv");
    if (accountNumber !== undefined && !/^[0-9]{6,19}$/.test(accountNumber)) {
        throw new Error("Số tài khoản cấu hình webhook cần có 6–19 chữ số.");
    }

    const token = webhook.tokenEnv === undefined ? undefined : readEnv(variables, webhook.tokenEnv, "tokenEnv");
    if (token !== undefined && /[\r\n]/.test(token)) throw new Error("Token webhook không được xuống dòng.");
    return { console: outputs.console, webhook: { endpoint, accountNumber, token } };
}
