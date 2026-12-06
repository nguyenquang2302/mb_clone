# Cấu hình worker thanh toán CiCi

`src/main.ts` là điểm chạy worker hiện tại. Dữ liệu giao dịch MB được kiểm tra và chuẩn hóa trong `src/banks/mb/payment.ts`. Phần gửi sang CiCi nằm tại `src/delivery/cici.ts`.

## Nâng cấp MB hiện có

Giữ lệnh chạy của Windows Service và các biến `CICI_MB_ACCOUNT_NUMBER`, `CICI_MB_PAYMENT_URL`, `CICI_MB_PAYMENT_TOKEN`. Cài phụ thuộc từ lockfile bằng `npm ci`. Khi chưa có file cấu hình mới, worker đọc ba biến này theo cách cũ.

## Dùng cấu hình theo ngân hàng

1. Sao chép `banks.example.yml` thành `banks.yml` trong thư mục `config`. Có thể đặt `CICI_BANK_CONFIG_PATH` là đường dẫn tuyệt đối tới file, nhất là khi Windows Service chạy với thư mục làm việc khác.
2. Trong `gateways`, `accountEnv` trỏ tới biến giữ số tài khoản nhận. `webhook` là tên mục tương ứng trong `webhooks`.
3. Trong `webhooks`, `urlEnv` và `tokenEnv` trỏ tới biến giữ URL CiCi và token. Lưu giá trị thật trong môi trường của dịch vụ hoặc file `.env` cục bộ. Giữ nguyên các chữ số 0 ở đầu số tài khoản.

Bản này chạy một gateway `MBBANK`. Có thể lưu khai báo VCB hoặc TPBank ở trạng thái tắt để chuẩn bị mở rộng. Nếu mọi gateway đều tắt, worker kết thúc sau khi đọc cấu hình.

Endpoint MB dùng đường dẫn `/api/mb/payment` qua HTTPS hoặc HTTP loopback nếu cùng máy CiCi Server. Với CA nội bộ, đặt `NODE_EXTRA_CA_CERTS` trong môi trường dịch vụ trước lúc Node khởi động. CiCi chịu trách nhiệm chống cộng ví hoặc thanh toán trùng. Khi gửi lặp, worker giữ nguyên mã giao dịch.

Chạy `npm run test:payments` để kiểm tra cấu hình, định dạng giao dịch và phản hồi webhook với đầu nhận loopback thử nghiệm.

## Xem lịch sử MB trên console

Lệnh xem trước chỉ cần Node.js để đọc file cục bộ và chạy riêng với worker thanh toán. Mở PowerShell trong thư mục dự án.

```powershell
npm.cmd run preview:mb
npm.cmd run preview:mb -- "D:\bank\mb-history.json"
```

Lệnh đầu in giao dịch mẫu. Lệnh thứ hai đọc file JSON giao dịch đã có, dạng mảng hoặc `{"transactions":[...]}`. Mỗi dòng có thể chứa `transactionDate`, `accountNumber`, `refNo`, `creditAmount`, `debitAmount` và `transactionDesc`. Console hiển thị bốn số cuối của tài khoản. Lệnh xem trước dùng được khi chưa cấu hình webhook.
