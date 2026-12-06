import { createHash } from "node:crypto";
import { appendFileSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import type { PaymentTransaction } from "../payments/transaction";

export function deliveryReceiptKey(service: string, destination: string, payment: PaymentTransaction): string {
    return createHash("sha256").update(JSON.stringify([
        service, destination, payment.bank, payment.recipientAccount, payment.transactionId,
    ])).digest("hex");
}

export function openDeliveryReceipts(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    const lockPath = `${path}.lock`;
    let lock: number;
    try {
        lock = openSync(lockPath, "wx", 0o600);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
            throw new Error("Sổ ghi nhận lần gửi đang được sử dụng. Kiểm tra tiến trình đang chạy.");
        }
        throw error;
    }

    const close = () => {
        closeSync(lock);
        unlinkSync(lockPath);
    };

    try {
        const file = openSync(path, "a+", 0o600);
        try {
            const keys = new Set(readFileSync(file, "utf8").split(/\r?\n/));
            return {
                has: (key: string) => keys.has(key),
                record(key: string) {
                    appendFileSync(file, `\n${key}\n`, "utf8");
                    fsyncSync(file);
                    keys.add(key);
                },
                close() {
                    try {
                        closeSync(file);
                    } finally {
                        close();
                    }
                },
            };
        } catch (error) {
            closeSync(file);
            throw error;
        }
    } catch (error) {
        close();
        throw error;
    }
}
