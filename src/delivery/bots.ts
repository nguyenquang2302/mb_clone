import type { PaymentTransaction } from "../payments/transaction";

export interface TelegramTarget {
    token: string;
    chatId: string;
}

export interface DiscordTarget {
    token: string;
    channelId: string;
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
