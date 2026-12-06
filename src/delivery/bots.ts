import type { PaymentTransaction } from "../payments/transaction";
import { deliveryReceiptKey, openDeliveryReceipts } from "./receipts";

export interface TelegramTarget {
    token: string;
    chatId: string;
}

export interface DiscordTarget {
    token: string;
    channelId: string;
}

export interface BotDeliveryConfig {
    telegram?: TelegramTarget;
    discord?: DiscordTarget;
    receiptsPath: string;
}

const vnd = new Intl.NumberFormat("vi-VN");

function transactionMessage(payment: PaymentTransaction): string {
    const date = payment.sourceDate?.replace(/\p{Cc}+/gu, " ").slice(0, 80);
    return [
        `${payment.bank} nhận ${vnd.format(payment.amountVnd)} đ`,
        `Tài khoản ••••${payment.recipientAccount.slice(-4)}`,
        `Mã giao dịch ${payment.transactionId}`,
        date && `Thời gian ${date}`,
    ].filter(Boolean).join("\n");
}

async function postBotMessage(service: "Telegram" | "Discord", url: string,
    body: object, authorization?: string): Promise<boolean> {
    try {
        const response = await fetch(url, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
            headers: {
                "Content-Type": "application/json",
                ...(authorization ? { Authorization: authorization } : {}),
            },
            body: JSON.stringify(body),
        });

        if (response.ok && service === "Telegram") {
            const result = await response.json() as { ok?: unknown } | null;
            if (result?.ok === true) return true;
            console.error("Telegram không xác nhận đã gửi thông báo.");
            return false;
        }
        await response.body?.cancel();
        if (response.ok) return true;
        console.error(`${service} trả HTTP ${response.status}.`);
    } catch {
        // A Telegram URL contains its token. Keep URLs and response bodies out of logs.
        console.error(`Gửi thông báo ${service} thất bại hoặc hết thời gian chờ.`);
    }
    return false;
}

export function sendTelegram(payment: PaymentTransaction, target: TelegramTarget): Promise<boolean> {
    return postBotMessage("Telegram", `https://api.telegram.org/bot${target.token}/sendMessage`, {
        chat_id: target.chatId,
        text: transactionMessage(payment),
    });
}

export function sendDiscord(payment: PaymentTransaction, target: DiscordTarget): Promise<boolean> {
    return postBotMessage("Discord", `https://discord.com/api/v10/channels/${target.channelId}/messages`, {
        content: transactionMessage(payment),
        allowed_mentions: { parse: [] },
    }, `Bot ${target.token}`);
}

export async function notifyBots(payments: readonly PaymentTransaction[], config: BotDeliveryConfig): Promise<boolean> {
    if (payments.length === 0) return true;

    const { telegram, discord } = config;
    const deliveries: {
        name: "Telegram" | "Discord";
        destination: string;
        send(payment: PaymentTransaction): Promise<boolean>;
    }[] = [];
    if (telegram) deliveries.push({
        name: "Telegram",
        destination: telegram.chatId,
        send: payment => sendTelegram(payment, telegram),
    });
    if (discord) deliveries.push({
        name: "Discord",
        destination: discord.channelId,
        send: payment => sendDiscord(payment, discord),
    });

    let allSent = true;
    try {
        const receipts = openDeliveryReceipts(config.receiptsPath);
        try {
            for (const delivery of deliveries) {
                let sent = 0;
                let failed = 0;
                let skipped = 0;
                for (const payment of payments) {
                    const key = deliveryReceiptKey(delivery.name, delivery.destination, payment);
                    if (receipts.has(key)) {
                        skipped++;
                    } else if (await delivery.send(payment)) {
                        receipts.record(key);
                        sent++;
                    } else {
                        failed++;
                    }
                }
                if (failed > 0) allSent = false;
                const skippedText = skipped ? ` Bỏ qua ${skipped} giao dịch đã báo.` : "";
                console.log(`${delivery.name} đã nhận ${sent} giao dịch. Gửi lỗi: ${failed}.${skippedText}`);
            }
        } finally {
            receipts.close();
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xử lý được sổ thông báo bot.");
        return false;
    }
    return allSent;
}
