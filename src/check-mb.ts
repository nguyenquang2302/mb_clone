import MB from "./banks/mb/MB";
import "dotenv/config";

async function main() {
    const username = process.env.MB_USERNAME || "";
    const password = process.env.MB_PASSWORD || "";
    const target = (process.env.CICI_MB_ACCOUNT_NUMBER || "").trim();
    if (!username || !password) throw new Error("Thieu MB_USERNAME / MB_PASSWORD");
    if (!/^[0-9]{6,19}$/.test(target)) throw new Error("CICI_MB_ACCOUNT_NUMBER thieu hoac khong hop le");
    const mask = (s: string) => s ? "****" + s.slice(-4) + ` (${s.length} chu so)` : "(trong)";
    console.log("Tai khoan cau hinh:", mask(target));
    const mb = new MB({ username, password });
    const balance = await mb.getBalance();
    const accounts = balance?.balances ?? [];
    console.log("So tai khoan MB tra ve:", accounts.length);
    let matched = false;
    for (const account of accounts) {
        const number = String(account.number ?? "").trim();
        const same = number === target;
        matched ||= same;
        console.log("Tai khoan:", mask(number), "|", same ? "KHOP" : "KHONG KHOP");
    }
    console.log("Tim thay tai khoan cau hinh:", matched ? "CO" : "KHONG");
    const today = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric"
    }).format(new Date());
    try {
        const txs = await mb.getTransactionsHistory({accountNumber: target, fromDate: today, toDate: today});
        if (!Array.isArray(txs)) {
            console.log("Truy van truc tiep: phan hoi khong phai danh sach giao dich");
        } else {
            console.log("Truy van truc tiep: MB tra ve", txs.length, "giao dich;");
            console.log("Giao dich tien vao:", txs.filter(tx => Number(tx.creditAmount ?? 0) > 0).length);
            for (const [i, tx] of txs.entries()) {
                console.log("\n========== GIAO DICH " + (i + 1) + " ==========");
                console.log(JSON.stringify({
                    accountNumber: mask(target),
                    transactionDate: tx.transactionDate ?? null,
                    postDate: tx.postDate ?? null,
                    creditAmount: tx.creditAmount ?? null,
                    debitAmount: tx.debitAmount ?? null,
                    transactionDesc: tx.transactionDesc ?? "",
                    refNo: tx.refNo ?? null,
                    balanceAvailable: tx.balanceAvailable ?? null,
                }, null, 2));
            }
            if (!txs.length) console.log("Danh sach rong: chua du de xac nhan tai khoan duoc ho tro.");
        }
    } catch {
        console.log("Truy van truc tiep: THAT BAI (khong in loi goc de tranh lo thong tin).");
    }
    console.log("Hoan tat. Khong gui giao dich sang CiCi, khong cong tien.");
}
main().catch(() => { console.error("Kiem tra that bai. Kiem tra .env va ket noi MB; khong in chi tiet nhay cam."); process.exitCode = 1; });
