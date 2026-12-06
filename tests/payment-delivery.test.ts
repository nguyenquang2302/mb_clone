import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { normalizeMbPayment } from "../src/banks/mb/payment";
import { loadMbDeliveryConfig } from "../src/config/banks";
import { sendPaymentToCiCi } from "../src/delivery/cici";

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
});

test("the YAML sample routes the MB account and keeps future providers disabled", () => {
    const config = loadMbDeliveryConfig({ ...env, CICI_BANK_CONFIG_PATH: "config/banks.example.yml" });
    assert.equal(config?.accountNumber, env.CICI_MB_ACCOUNT_NUMBER);
    assert.equal(config?.endpoint.href, env.CICI_MB_PAYMENT_URL);
});

test("rejects malformed or unsupported active configuration instead of using the fallback", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mb-config-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "banks.yml");
    const input = { ...env, CICI_BANK_CONFIG_PATH: path };

    assert.throws(() => loadMbDeliveryConfig(input, dir), /Không đọc được/);
    writeFileSync(path, "gateways:\n  active: {type: VCBBANK, enabled: true}\n");
    assert.throws(() => loadMbDeliveryConfig(input, dir), /một gateway MBBANK/);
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
