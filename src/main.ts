import MB from "./MB";
import "dotenv/config";

// CiCi Billing FIX201 — MB Bank worker. Server là nguồn sự thật về thanh toán.
const username = process.env.MB_USERNAME || "";
const password = process.env.MB_PASSWORD || "";
const ciciPaymentUrl = (process.env.CICI_MB_PAYMENT_URL || "").trim();
const ciciSecret = (process.env.CICI_MB_PAYMENT_TOKEN || "").trim();
// Bắt buộc: số tài khoản nhận QR của hộ kinh doanh trong CiCi.
const receiverAccount = (process.env.CICI_MB_ACCOUNT_NUMBER || "").trim();

if (!username || !password) throw new Error("Thiếu MB_USERNAME hoặc MB_PASSWORD");
if (!ciciPaymentUrl) throw new Error("Thiếu CICI_MB_PAYMENT_URL");
if (ciciSecret.length < 32) throw new Error("CICI_MB_PAYMENT_TOKEN phải có ít nhất 32 ký tự");
const endpoint = new URL(ciciPaymentUrl);
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopback)) {
    throw new Error("CiCi Billing chỉ nhận HTTPS hoặc HTTP loopback (cùng máy Server)");
}
if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/api/mb/payment") {
    throw new Error("CICI_MB_PAYMENT_URL phải trỏ đúng tới /api/mb/payment");
}
if (!/^[0-9]{6,19}$/.test(receiverAccount)) {
    throw new Error("CICI_MB_ACCOUNT_NUMBER phải có 6–19 chữ số");
}

const mb = new MB({ username, password });
const CHECK_INTERVAL = 60 * 1000;
const REQUEST_TIMEOUT = 15 * 1000;
const TIME_ZONE = "Asia/Ho_Chi_Minh";

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getToday(): string {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric",
    }).format(new Date());
}

type BankTransaction = {
    accountNumber: string;
    transactionDate?: string | null;
    creditAmount?: unknown;
    transactionDesc?: unknown;
    refNo?: unknown;
};

// Chỉ những code dưới đây mới xác nhận Server đã ghi nhận giao dịch.
const recordedCodes: Record<string, string> = {
    credited: "Đã cộng tiền vào ví",
    already_credited: "Đã cộng ví trước đó, không cộng lại",
    order_paid: "Đã thanh toán đơn hàng",
    already_paid: "Đơn đã được ghi nhận trước đó",
    already_paid_by_cashier: "Đã ghi nhận khoản thu do thu ngân xác nhận trước đó",
    already_under_review: "Giao dịch đã nằm trong danh sách đối soát",
};

async function sendPaymentToCiCi(tx: BankTransaction): Promise<boolean> {
    const amount = Number(tx.creditAmount ?? 0);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1_000_000_000) return false;

    const refNo = String(tx.refNo ?? "").trim();
    const content = String(tx.transactionDesc ?? "");
    const account = tx.accountNumber;
    if (!/^[!-~]{1,64}$/.test(refNo) || !/[A-Za-z0-9]/.test(refNo)) {
        console.warn("⚠️ refNo thiếu hoặc không hợp lệ; bỏ qua, cần đối soát thủ công.");
        return false;
    }
    if (!/^[0-9]{6,19}$/.test(account) || content.length < 1 || content.length > 512) {
        console.warn("⚠️ Tài khoản nhận hoặc nội dung không hợp lệ; cần đối soát thủ công.");
        return false;
    }
    const hint = /(?:CICIN[0-9]{20}|CICI\s+NAPNET)/i.test(content) ? "Nạp ví hội viên" :
        /(?:CICID[0-9]{20}|CICI\s+DH)/i.test(content) ? "Thanh toán đơn hàng" : "Chờ đối soát";
    console.log(`📤 ${hint} | ${amount.toLocaleString("vi-VN")} đ | Ref: ${refNo}`);
    console.log("Nội dung:", JSON.stringify(content));

    try {
        const response = await fetch(endpoint.toString(), {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT),
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Authorization": `Bearer ${ciciSecret}`,
            },
            body: JSON.stringify({ payment: {
                transaction_id: refNo,
                amount,
                content, // Giữ nguyên nội dung ngân hàng, Server tự phân loại.
                date: tx.transactionDate ?? null,
                account_receiver: account, // Tài khoản thực tế đang truy vấn, không lấy tài khoản người gửi.
                gate: "MBBANK",
            } }),
        });
        const result = await response.json().catch(() => null) as { code?: unknown } | null;
        const code = typeof result?.code === "string" ? result.code : "";
        // FIX201 trả { code, credited/paid, ... }, KHÔNG phải { success, status } của Laravel.
        if (response.ok && Object.prototype.hasOwnProperty.call(recordedCodes, code)) {
            console.log(`✅ ${recordedCodes[code]} (${code})`);
            return true;
        }
        // BankSettlement ghi DB rồi mới trả HTTP 409 requires_review.
        // Đây không phải thanh toán thành công; cần nhân viên đối soát.
        if (response.status === 409 && code === "requires_review") {
            console.warn("⚠️ Server đã lưu giao dịch, cần đối soát thủ công (chưa cộng tiền/thanh toán tự động).");
            return true;
        }
        if (response.status === 401) console.error("❌ HTTP 401: kiểm tra token MB Bank trong CiCi.");
        else if (response.status === 403) console.error("❌ HTTP 403: cần HTTPS hoặc HTTP cùng máy Server.");
        else if (code === "bank_settlement_not_enabled") console.error("❌ BankSettlement chưa bật trên Server.");
        else if (code === "recipient_not_configured") console.warn("⚠️ Tài khoản nhận không khớp cấu hình QR của CiCi.");
        else if (code === "bank_identity_conflict") console.error("❌ Mã giao dịch trùng nhưng dữ liệu khác; cần kiểm tra thủ công.");
        else if (code === "duplicate_bank_transaction_retry" || code === "database_busy") console.warn("⚠️ Server bận, sẽ gửi lại ở vòng sau.");
        else console.warn(`⚠️ Chưa xác nhận ghi nhận: HTTP ${response.status}, code=${code || "unknown"}`);
        return false;
    } catch {
        console.error("❌ Không kết nối được CiCi hoặc hết thời gian chờ; sẽ quét lại.");
        return false;
    }
}

async function getTodayTransactions(): Promise<BankTransaction[]> {
    // When configured, query the exact receiving account directly. MB business
    // accounts can be omitted from getBalance() even though history is accessible.
    const numbers = [receiverAccount];
    const today = getToday();
    const result: BankTransaction[] = [];
    for (const number of numbers) {
        try {
            console.log(`🔎 Truy vấn lịch sử MB: ****${number.slice(-4)}`);
            const transactions = await mb.getTransactionsHistory({
                accountNumber: number,
                fromDate: today,
                toDate: today,
            });
            if (!Array.isArray(transactions)) throw new Error("Invalid transaction history");
            for (const tx of transactions) {
                result.push({
                    accountNumber: number,
                    transactionDate: tx.transactionDate ?? null,
                    creditAmount: tx.creditAmount ?? null,
                    transactionDesc: tx.transactionDesc ?? "",
                    refNo: tx.refNo ?? null,
                });
            }
        } catch {
            console.error(`❌ Không lấy được lịch sử ****${number.slice(-4)}; sẽ thử lại vòng sau.`);
        }
    }
    return result;
}

async function runOnce(): Promise<void> {
    console.log(`\n🔍 Kiểm tra MB: ${new Date().toLocaleString("vi-VN", { timeZone: TIME_ZONE })}`);
    try {
        const transactions = await getTodayTransactions();
        let sent = 0;
        let recorded = 0;
        for (const tx of transactions) {
            const amount = Number(tx.creditAmount ?? 0);
            if (!Number.isFinite(amount) || amount <= 0) continue; // Không gửi tiền ra.
            sent++;
            if (await sendPaymentToCiCi(tx)) recorded++;
        }
        console.log(`📊 Giao dịch tiền vào: ${sent} | Server xác nhận đã ghi nhận/đối soát: ${recorded}`);
    } catch {
        console.error("❌ Lỗi vòng kiểm tra MB; sẽ thử lại vòng sau.");
    }
}

async function loop(): Promise<void> {
    console.log("🏦 CICI MB PAYMENT SERVICE | 60 giây | Chống trùng: CiCi Billing Database");
    console.log(`Tài khoản nhận: ****${receiverAccount.slice(-4)} | Truy vấn trực tiếp`);
    // Không chạy nhiều vòng chồng nhau. Không đánh dấu đã gửi vĩnh viễn tại worker.
    while (true) {
        await runOnce();
        await sleep(CHECK_INTERVAL);
    }
}

loop().catch(() => {
    console.error("❌ Worker MB dừng do lỗi nghiêm trọng.");
    process.exit(1);
});
