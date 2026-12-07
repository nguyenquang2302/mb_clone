import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { normalizeMbPayment } from "../src/banks/mb/payment";
import { normalizeVcbPayment } from "../src/banks/vcb/payment";
import { normalizeVcbHistory } from "../src/banks/vcb/history";
import { runGatewayPlan } from "../src/gateways";
import { processPaymentBatch } from "../src/banks/worker";
import { loadMbDeliveryConfig, loadMbHistoryOutputs, loadNamedHistoryGateway, loadGatewayPlan } from "../src/config/banks";
import { loadPaymentEnvironment } from "../src/config/environment";
import { deliveryReceiptKey, openDeliveryReceipts } from "../src/delivery/receipts";
import { sendHistoryWebhook, sendHistoryWebhooks, sendPaymentToCiCi } from "../src/delivery/cici";

const env = {
    CICI_MB_ACCOUNT_NUMBER: "000123456789",
    CICI_MB_PAYMENT_TOKEN: "fixture-token-never-used-outside-tests",
    CICI_MB_PAYMENT_URL: "https://cici.example.invalid:5443/api/mb/payment",
};
const fixture = {
    accountNumber: env.CICI_MB_ACCOUNT_NUMBER,
    transactionDate: "06/12/2026 10:30:00",
    creditAmount: "15000",
    transactionDesc: "CICI TEST FIXTURE",
    refNo: "MB-FIXTURE-001",
};

test("keeps the existing CICI_MB_* configuration without banks.yml", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-legacy-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const config = loadMbDeliveryConfig(env, dir);

    assert.equal(config?.accountNumber, env.CICI_MB_ACCOUNT_NUMBER);
    assert.equal(config?.endpoint.href, env.CICI_MB_PAYMENT_URL);
    assert.equal(config?.token, env.CICI_MB_PAYMENT_TOKEN);
    assert.equal(config?.showConsole, false);
});

test("the YAML sample enables console preview and skips webhook settings", () => {
    const config = { CICI_BANK_CONFIG_PATH: "config/banks.example.yml" };
    assert.deepEqual(loadMbHistoryOutputs(process.cwd(), config), { console: true });
    assert.equal(loadMbDeliveryConfig(config), null);
});

test("reads the worker console flag while keeping the configured CiCi route", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-worker-console-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    writeFileSync(path, `
outputs: {console: true, webhook: true}
gateways:
  mb_bank_1: {type: MBBANK, enabled: true, accountEnv: CICI_MB_ACCOUNT_NUMBER, webhook: cici}
webhooks:
  cici: {urlEnv: CICI_MB_PAYMENT_URL, tokenEnv: CICI_MB_PAYMENT_TOKEN}
`);
    const config = loadMbDeliveryConfig({ ...env, CICI_BANK_CONFIG_PATH: path }, dir);

    assert.equal(config?.showConsole, true);
    assert.equal(config?.endpoint.href, env.CICI_MB_PAYMENT_URL);
});

test("disabled outputs don't validate gateways or webhook URL and token", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-disabled-outputs-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    writeFileSync(path, "outputs: {console: false, webhook: false}\nwebhooks: invalid\n");
    const variables = { CICI_BANK_CONFIG_PATH: path };

    assert.deepEqual(loadMbHistoryOutputs(dir, variables), { console: false });
    assert.equal(loadMbDeliveryConfig(variables, dir), null);
});

test("loads an explicit .env from a different working directory with process variables taking priority", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-env-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "worker.env");
    const config = join(dir, "banks.yml");
    writeFileSync(path, `CICI_BANK_CONFIG_PATH=${config}\nOUT_URL=http://192.0.2.42:9090/inbox?source=mb\nOUT_TOKEN=file-token\n`);
    writeFileSync(config, `
outputs: {console: false, webhook: true}
gateways:
  mb_bank_1: {type: MBBANK, enabled: true, webhook: arbitrary}
webhooks:
  arbitrary: {urlEnv: OUT_URL, tokenEnv: OUT_TOKEN}
`);
    const variables = loadPaymentEnvironment(process.cwd(), { CICI_ENV_PATH: path, OUT_TOKEN: "value-from-service" });
    const outputs = loadMbHistoryOutputs(process.cwd(), variables);

    assert.equal(outputs.console, false);
    assert.equal(outputs.webhook?.endpoint.href, "http://192.0.2.42:9090/inbox?source=mb");
    assert.equal(outputs.webhook?.token, "value-from-service");
});

test("rejects malformed or unsupported active configuration instead of using the fallback", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-config-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    const input = { ...env, CICI_BANK_CONFIG_PATH: path };

    assert.throws(() => loadMbDeliveryConfig(input, dir), /Không đọc được/);
    writeFileSync(path, "gateways:\n  active: {type: VCBBANK, enabled: true}\n");
    assert.equal(loadMbDeliveryConfig(input, dir), null);
    writeFileSync(path, "gateways:\n  active: {type: MBBANK, enabled: false}\n");
    assert.equal(loadMbDeliveryConfig(input, dir), null);
    writeFileSync(path, "gateways: {}\ngateways: {}\n");
    assert.throws(() => loadMbDeliveryConfig(input, dir), /cú pháp YAML/);
});

test("requires the MB route and secure transport before sending", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-transport-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const url of [
        "http://cici.example.invalid:5080/api/mb/payment",
        "https://cici.example.invalid/api/vcb/payment",
        "https://cici.example.invalid/api/mb/payment?unused=1",
    ]) {
        assert.throws(() => loadMbDeliveryConfig({ ...env, CICI_MB_PAYMENT_URL: url }, dir));
    }
    assert.doesNotThrow(() => loadMbDeliveryConfig({
        ...env, CICI_MB_PAYMENT_URL: "http://127.0.0.1:5080/api/mb/payment",
    }, dir));
});

test("normalizes the MB credits and preserves reference, date, memo and leading zeros", () => {
    assert.deepEqual(normalizeMbPayment(fixture), {
        bank: "MBBANK",
        transactionId: fixture.refNo,
        recipientAccount: fixture.accountNumber,
        amountVnd: 15000,
        content: fixture.transactionDesc,
        sourceDate: fixture.transactionDate,
    });
    for (const creditAmount of [0, -100, 1.5, "x", true, 1_000_000_001]) {
        assert.equal(normalizeMbPayment({ ...fixture, creditAmount }), null);
    }
    assert.equal(normalizeMbPayment({ ...fixture, refNo: "" }), null);
});

test("uses the existing CiCi contract and respects recorded, review and retry responses", async (t) => {
    const requests: { url?: string; authorization?: string; body: string }[] = [];
    let response = { status: 200, code: "credited" };
    const server = createServer((req, res) => {
        let body = "";
        req.on("data", chunk => { body += String(chunk); });
        req.on("end", () => {
            requests.push({ url: req.url, authorization: req.headers.authorization, body });
            if (response.status === 302) res.setHeader("Location", "/unexpected-destination");
            res.writeHead(response.status, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ code: response.code }));
        });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => new Promise<void>((done) => server.close(() => done())));

    const port = (server.address() as AddressInfo).port;
    const config = {
        accountNumber: env.CICI_MB_ACCOUNT_NUMBER,
        token: env.CICI_MB_PAYMENT_TOKEN,
        endpoint: new URL(`http://127.0.0.1:${port}/api/mb/payment`),
    };
    const payment = normalizeMbPayment(fixture);
    assert.ok(payment);
    assert.equal(await sendPaymentToCiCi(payment, config), true);
    assert.deepEqual(requests[0], {
        url: "/api/mb/payment",
        authorization: `Bearer ${env.CICI_MB_PAYMENT_TOKEN}`,
        body: JSON.stringify({ payment: {
            transaction_id: fixture.refNo,
            amount: 15000,
            content: fixture.transactionDesc,
            date: fixture.transactionDate,
            account_receiver: fixture.accountNumber,
            gate: "MBBANK",
        } }),
    });

    for (const [status, code, accepted] of [
        [200, "already_credited", true],
        [200, "manual_linked", true],
        [409, "requires_review", true],
        [409, "bank_identity_conflict", false],
        [503, "database_busy", false],
        [200, "unexpected_response", false],
        [302, "", false],
    ] as const) {
        response = { status, code };
        assert.equal(await sendPaymentToCiCi(payment, config), accepted);
    }

    assert.equal(await sendPaymentToCiCi({ ...payment, recipientAccount: "123456" }, config), false);
    assert.equal(requests.length, 8);
    assert.ok(requests.every(req => req.url === "/api/mb/payment"));
});

test("the history webhook posts to an arbitrary configured URL without a token", async (t) => {
    const requests: { url?: string; authorization?: string; body: unknown }[] = [];
    const server = createServer((req, res) => {
        let body = "";
        req.on("data", chunk => { body += String(chunk); });
        req.on("end", () => {
            requests.push({ url: req.url, authorization: req.headers.authorization, body: JSON.parse(body) });
            res.writeHead(204);
            res.end();
        });
    });
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    t.after(() => new Promise<void>(done => server.close(() => done())));

    const port = (server.address() as AddressInfo).port;
    const dir = mkdtempSync(join(tmpdir(), "mb-history-hook-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    writeFileSync(path, `
outputs: {console: false, webhook: true}
gateways:
  mb_bank_1: {type: MBBANK, enabled: true, webhook: arbitrary}
webhooks:
  arbitrary:
    url: "http://127.0.0.1:${port}/custom/receiver?source=mb"
`);
    const { webhook } = loadMbHistoryOutputs(dir, { CICI_BANK_CONFIG_PATH: path });
    const payment = normalizeMbPayment(fixture);
    assert.ok(webhook && payment);
    assert.equal(await sendHistoryWebhook(payment, webhook), true);
    assert.deepEqual(requests, [{
        url: "/custom/receiver?source=mb",
        authorization: undefined,
        body: { payment: {
            transaction_id: fixture.refNo,
            amount: 15000,
            content: fixture.transactionDesc,
            date: fixture.transactionDate,
            account_receiver: fixture.accountNumber,
            gate: "MBBANK",
        } },
    }]);
});

test("validates only the bot enabled by a gateway output override", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-bot-config-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "banks.yml");
    writeFileSync(file, `
outputs: {console: false, webhook: false}
gateways:
  mb: {type: MBBANK, enabled: true, telegram: staff, discord: unused, outputs: {telegram: true}}
webhooks: unused
bots:
  staff: {tokenEnv: TEST_TOKEN, chatIdEnv: TEST_CHAT_ID}
  unused: {tokenEnv: UNSET_DISCORD_TOKEN, channelIdEnv: UNSET_DISCORD_CHANNEL}
`);
    const variables = {
        CICI_BANK_CONFIG_PATH: file,
        CICI_BOT_RECEIPTS_PATH: "bot-receipts.log",
        TEST_TOKEN: "123456:fixture-only",
        TEST_CHAT_ID: "-100001",
    };
    assert.deepEqual(loadMbHistoryOutputs(dir, variables), {
        console: false,
        bots: {
            receiptsPath: join(dir, "bot-receipts.log"),
            telegram: { token: "123456:fixture-only", chatId: "-100001" },
        },
    });
    assert.throws(() => loadMbHistoryOutputs(dir, { ...variables, TEST_TOKEN: "" }), /Thiếu biến môi trường TEST_TOKEN/);
    assert.equal(loadMbDeliveryConfig(variables, dir), null);
});

test("persists confirmed bot deliveries independently of other destinations", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-receipts-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "receipts.log");
    const payment = normalizeMbPayment(fixture);
    assert.ok(payment);
    const telegram = deliveryReceiptKey("Telegram", "-100001", payment);
    const discord = deliveryReceiptKey("Discord", "100001", payment);

    const first = openDeliveryReceipts(file);
    try {
        assert.throws(() => openDeliveryReceipts(file), /đang được sử dụng/);
        first.record(telegram);
    } finally {
        first.close();
    }

    const second = openDeliveryReceipts(file);
    try {
        assert.equal(second.has(telegram), true);
        assert.equal(second.has(discord), false);
    } finally {
        second.close();
    }
});

test("enables worker bots while keeping CiCi available when bot configuration is incomplete", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-worker-bots-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    writeFileSync(path, `
outputs: {webhook: true, discord: true}
gateways:
  mb: {type: MBBANK, enabled: true, accountEnv: CICI_MB_ACCOUNT_NUMBER, webhook: cici, discord: staff}
webhooks:
  cici: {urlEnv: CICI_MB_PAYMENT_URL, tokenEnv: CICI_MB_PAYMENT_TOKEN}
bots:
  staff: {tokenEnv: D_TOKEN, channelIdEnv: D_CHANNEL}
`);
    const variables = { ...env, CICI_BANK_CONFIG_PATH: path, D_CHANNEL: "123456" };
    const valid = loadMbDeliveryConfig({ ...variables, D_TOKEN: "fixture.discord.token" }, dir);
    assert.deepEqual(valid?.bots?.discord, { token: "fixture.discord.token", channelId: "123456" });

    const missingToken = loadMbDeliveryConfig(variables, dir);
    assert.equal(missingToken?.endpoint.href, env.CICI_MB_PAYMENT_URL);
    assert.equal(missingToken?.bots, undefined);
    assert.match(missingToken?.botConfigError ?? "", /Thiếu biến môi trường D_TOKEN/);
});

test("normalizes VCB history with Payment Service reference and Vietnam posting time", () => {
    const row = {
        CD: "+", Reference: "VCB-FIXTURE", Amount: "10,500.00", Description: "VCB TEST",
        PostingDate: "2026-12-06", PostingTime: "003000", curCode: "VND",
    };
    assert.deepEqual(normalizeVcbPayment(row, "000123456789"), {
        bank: "VCBBANK",
        transactionId: "vcbbank-VCB-FIXTURE",
        recipientAccount: "000123456789",
        amountVnd: 10500,
        content: "VCB TEST",
        sourceDate: "2026-12-05T17:30:00.000Z",
    });

    for (const fields of [
        { CD: "-" }, { Amount: "15,00" }, { Amount: "1500.5" }, { curCode: "USD" },
        { PostingDate: "2026-11-31" }, { PostingTime: "250000" }, { accountNumber: "000123456780" },
    ]) {
        assert.equal(normalizeVcbPayment({ ...row, ...fields }, "000123456789"), null);
    }
});

test("accepts normalized VCB exports and keeps their transaction ID", () => {
    const row = {
        gate: "VCBBANK", transaction_id: "vcbbank-OLD-01", account_receiver: "000123456789",
        amount: 80000, content: "VCB EXPORT", date: "2026-12-06T10:30:00+07:00",
    };
    assert.equal(normalizeVcbPayment(row)?.transactionId, row.transaction_id);
    assert.equal(normalizeVcbPayment(row)?.sourceDate, "2026-12-06T03:30:00.000Z");
    assert.equal(normalizeVcbPayment({ ...row, gate: "MBBANK" }), null);
    assert.equal(normalizeVcbPayment({ ...row, amount: -80000 }), null);
    assert.equal(normalizeVcbPayment({ ...row, date: "2026-12-06T10:30:00" }), null);
    assert.equal(normalizeVcbPayment(row, "000123456780"), null);
});

test("selects a VCB file gateway alongside the MB worker without resolving disabled outputs", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vcb-file-config-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    writeFileSync(path, `
outputs: {console: false, webhook: true}
gateways:
  mb: {type: MBBANK, enabled: true, accountEnv: CICI_MB_ACCOUNT_NUMBER, webhook: mb}
  vcb:
    type: VCBBANK
    source: file
    enabled: true
    accountEnv: VCB_ACCOUNT
    webhook: vcb
    outputs: {console: true, webhook: false}
webhooks:
  mb: {urlEnv: CICI_MB_PAYMENT_URL, tokenEnv: CICI_MB_PAYMENT_TOKEN}
  vcb: {urlEnv: MISSING_VCB_URL, tokenEnv: MISSING_VCB_TOKEN}
`);
    const variables = { ...env, CICI_BANK_CONFIG_PATH: path, VCB_ACCOUNT: "000123456789" };
    assert.equal(loadMbDeliveryConfig(variables, dir)?.accountNumber, env.CICI_MB_ACCOUNT_NUMBER);
    assert.deepEqual(loadNamedHistoryGateway("vcb", dir, variables), {
        bank: "VCBBANK", console: true, accountNumber: "000123456789",
    });
    assert.throws(() => loadNamedHistoryGateway("missing", dir, variables), /gateways/);
});

test("retries failed VCB webhooks without replaying successful deliveries", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vcb-webhook-receipts-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const receiptsPath = join(dir, "receipts.log");
    const sentIds: string[] = [];
    let rejectSecond = true;
    const server = createServer((request, response) => {
        let body = "";
        request.setEncoding("utf8");
        request.on("data", (chunk: string) => { body += chunk; });
        request.on("end", () => {
            const id = JSON.parse(body).payment.transaction_id;
            sentIds.push(id);
            response.writeHead(id === "VCB-SECOND" && rejectSecond ? 503 : 204).end();
        });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));

    const port = (server.address() as AddressInfo).port;
    const target = { endpoint: new URL(`http://127.0.0.1:${port}/payments`) };
    const payment = normalizeVcbPayment({
        gate: "VCBBANK", transaction_id: "VCB-FIRST", account_receiver: "000123456789",
        amount: 10000, content: "VCB EXPORT", date: "2026-12-06T10:30:00+07:00",
    });
    assert.ok(payment);
    const payments = [payment, { ...payment, transactionId: "VCB-SECOND" }];
    assert.equal(await sendHistoryWebhooks(payments, target, receiptsPath), false);

    rejectSecond = false;
    assert.equal(await sendHistoryWebhooks(payments, target, receiptsPath), true);
    assert.equal(await sendHistoryWebhooks(payments, target, receiptsPath), true);
    assert.deepEqual(sentIds, ["VCB-FIRST", "VCB-SECOND", "VCB-SECOND"]);
});

test("VCB offline adapter normalizes Payment Service rows without network access", () => {
    const account = "000123456789";
    const row = {
        CD: "+", curCode: "VND", Reference: "DEMO-001",
        Amount: "15,000", Description: "fixture",
        PostingDate: "2026-12-06", PostingTime: "083000",
    };
    assert.deepEqual(normalizeVcbHistory([row, { ...row, CD: "-" }], account), [{
        bank: "VCBBANK",
        transactionId: "vcbbank-DEMO-001",
        recipientAccount: account,
        amountVnd: 15000,
        content: "fixture",
        sourceDate: "2026-12-06T01:30:00.000Z",
    }]);
    assert.throws(() => normalizeVcbHistory([row]), /accountEnv/);
    assert.deepEqual(normalizeVcbHistory([{ ...row, accountNumber: "999999999" }], account), []);
});

test("main reads all enabled gateways and isolates invalid configs", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "gateway-plan-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    writeFileSync(path, `
outputs: {console: true, webhook: false}
gateways:
  mb1: {type: MBBANK, enabled: true, accountEnv: ACCOUNT1, usernameEnv: USER1, passwordEnv: PASS1}
  mb2: {type: MBBANK, enabled: true, accountEnv: ACCOUNT2, usernameEnv: USER2, passwordEnv: PASS2, intervalSec: 30}
  vcb1: {type: VCBBANK, source: file, enabled: true, historyPath: vcb.json, accountEnv: VCB_ACCOUNT}
  bad: {type: VCBBANK, source: live, enabled: true}
  off: {type: TPBANK, enabled: false}
`);
    const plan = loadGatewayPlan(dir, {
        CICI_BANK_CONFIG_PATH: path, ACCOUNT1: "000123456789", ACCOUNT2: "000123456790",
        USER1: "fixture-1", PASS1: "fixture-1", USER2: "fixture-2", PASS2: "fixture-2",
        VCB_ACCOUNT: "000123456791",
    });
    assert.deepEqual(plan.jobs.map(job => job.name), ["mb1", "mb2", "vcb1"]);
    assert.deepEqual(plan.errors.map(error => error.name), ["bad"]);
    assert.equal(plan.jobs[1].intervalMs, 30000);
    const started: string[] = [];
    await runGatewayPlan(plan, new AbortController().signal, async job => {
        started.push(job.name);
        if (job.name === "mb1") throw new Error("fixture failure");
    });
    assert.deepEqual(started, ["mb1", "mb2", "vcb1"]);
});

test("shared worker rejects wrong bank and account and completes only after delivery succeeds", async () => {
    const payment = normalizeVcbPayment({
        gate: "VCBBANK", transaction_id: "VCB-FIXTURE", account_receiver: "000123456789",
        amount: 10000, content: "fixture", date: "2026-12-06T10:30:00+07:00",
    });
    assert.ok(payment);
    const job = {
        name: "vcb", bank: "VCBBANK" as const, accountNumber: payment.recipientAccount,
        intervalMs: 60000, showConsole: false,
        webhook: { endpoint: new URL("https://example.invalid") },
    };
    let complete = 0;
    let accept = false;
    const source = {
        async read() { return undefined; },
        async deliverWebhook(payments: readonly import("../src/payments/transaction").PaymentTransaction[]) {
            assert.deepEqual(payments, [payment]);
            return accept;
        },
    };
    const batch = {
        payments: [payment, { ...payment, bank: "MBBANK" as const },
            { ...payment, recipientAccount: "000123456790" }],
        complete: () => { complete++; },
    };
    assert.equal(await processPaymentBatch(job, source, batch), false);
    assert.equal(complete, 0);
    accept = true;
    assert.equal(await processPaymentBatch(job, source, batch), true);
    assert.equal(complete, 1);
});
