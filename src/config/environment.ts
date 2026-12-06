import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";

export const projectDirectory = resolve(__dirname, "../..");

export function loadPaymentEnvironment(workingDirectory = process.cwd(),
    inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const explicit = inherited.CICI_ENV_PATH?.trim();
    const files = explicit ? [resolve(workingDirectory, explicit)] :
        new Set([resolve(workingDirectory, ".env"), resolve(projectDirectory, ".env")]);

    for (const path of files) {
        try {
            const values = parse(readFileSync(path));
            return { ...values, ...inherited };
        } catch (error) {
            if (!explicit && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
            throw new Error("Không đọc được file .env. Kiểm tra CICI_ENV_PATH và quyền đọc.");
        }
    }
    return inherited;
}
