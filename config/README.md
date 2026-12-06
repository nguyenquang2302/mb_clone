# Cấu hình worker thanh toán CiCi

`src/main.ts` là điểm chạy worker hiện tại. Dữ liệu giao dịch MB được kiểm tra và chuẩn hóa trong `src/banks/mb/payment.ts`. Phần gửi sang CiCi nằm tại `src/delivery/cici.ts`.

## Nâng cấp MB hiện có

Giữ lệnh chạy của Windows Service và các biến `CICI_MB_ACCOUNT_NUMBER`, `CICI_MB_PAYMENT_URL`, `CICI_MB_PAYMENT_TOKEN`. Cài phụ thuộc từ lockfile bằng `npm ci`. Khi chưa có file cấu hình mới, worker đọc ba biến này theo cách cũ.

## Cấu hình worker MB hiện tại

1. Sao chép `banks.example.yml` thành `banks.yml` trong thư mục `config` và đặt `outputs.webhook: true` để dùng worker hiện tại. Có thể đặt `CICI_BANK_CONFIG_PATH` là đường dẫn tuyệt đối tới file, nhất là khi Windows Service chạy với thư mục làm việc khác.
2. Trong `gateways`, `accountEnv` trỏ tới biến giữ số tài khoản nhận. `webhook` là tên mục tương ứng trong `webhooks`.
3. Trong `webhooks`, `urlEnv` và `tokenEnv` trỏ tới biến giữ URL CiCi và token. Lưu giá trị thật trong môi trường của dịch vụ hoặc file `.env` cục bộ. Giữ nguyên các chữ số 0 ở đầu số tài khoản.

`outputs.console: true` in bảng giao dịch khi worker đã nhận kết quả. Bảng chỉ hiển thị bốn số cuối của tài khoản. Mặc định worker ẩn bảng. Với `outputs.webhook: false`, dùng `main.ts --history` để in dữ liệu từ file JSON đã có.

Bản này chạy một gateway `MBBANK`. Có thể lưu khai báo VCB hoặc TPBank ở trạng thái tắt để chuẩn bị mở rộng. Nếu mọi gateway đều tắt, worker kết thúc sau khi đọc cấu hình.

Worker CiCi gửi tới đường dẫn `/api/mb/payment` qua HTTPS hoặc HTTP loopback nếu cùng máy CiCi Server. Với CA nội bộ, đặt `NODE_EXTRA_CA_CERTS` trong môi trường dịch vụ trước lúc Node khởi động. CiCi chịu trách nhiệm chống cộng ví hoặc thanh toán trùng. Khi gửi lặp, worker giữ nguyên mã giao dịch.

Chạy `npm run test:payments` để kiểm tra cấu hình, định dạng giao dịch và phản hồi webhook với đầu nhận loopback thử nghiệm.

## Xem lịch sử MB trên console

Lệnh xem trước chỉ cần Node.js để đọc file cục bộ và chạy riêng với worker thanh toán. Mở PowerShell trong thư mục dự án.

```powershell
npm.cmd run preview:mb
npm.cmd run preview:mb -- "D:\bank\mb-history.json"
```

Lệnh đầu in giao dịch mẫu. Lệnh thứ hai đọc file JSON giao dịch đã có, dạng mảng hoặc `{"transactions":[...]}`. Mỗi dòng có thể chứa `transactionDate`, `accountNumber`, `refNo`, `creditAmount`, `debitAmount` và `transactionDesc`. Console hiển thị bốn số cuối của tài khoản. Lệnh xem trước dùng được khi chưa cấu hình webhook.

## Chọn console và webhook khi xử lý file giao dịch

Sao chép `config/banks.example.yml` thành `config/banks.yml` nếu chưa có file. `npm.cmd run process:mb -- "D:\bank\mb-history.json"` đọc file giao dịch đã có rồi thực hiện các đầu ra trong `config/banks.yml`. Cài phụ thuộc dự án bằng `npm.cmd ci --include=dev` để dùng lệnh này. Để xem nhanh bằng Node.js, dùng `preview:mb`.

Anh cũng có thể chạy cùng bộ xử lý từ `main.ts` với tham số `--history`.

```powershell
npx.cmd tsx .\src\main.ts --history "D:\mb\mb-history.json"
```

Chế độ `--history` xử lý file một lần rồi thoát.

```yaml
outputs:
  console: true
  webhook: false
```

- `console: true` in bảng lịch sử. `console: false` ẩn bảng.
- `webhook: false` bỏ qua việc đọc URL, token và tài khoản dành cho webhook. Nếu cả hai đầu ra đều tắt, chương trình bỏ qua file giao dịch.
- `webhook: true` gửi giao dịch tiền vào từ file đã chỉ định. Gateway trỏ tới một mục trong `webhooks`. Mục đó có thể dùng `url` trực tiếp hoặc `urlEnv`. Cả HTTP lẫn HTTPS và đường dẫn do anh chọn đều được dùng. Có thể bỏ `tokenEnv` nếu đầu nhận dùng URL đơn thuần.
- Khi gửi vào CiCi, dùng URL và token tương ứng với đầu nhận đã cấu hình. CiCi áp dụng chính sách nhận kết nối ở phía Server.

Ví dụ cấu hình gửi tới một URL trực tiếp với bảng console đã tắt.

```yaml
outputs:
  console: false
  webhook: true
gateways:
  mb_bank_1:
    type: MBBANK
    enabled: true
    webhook: receiver
webhooks:
  receiver:
    url: "http://127.0.0.1:3000/inbox?source=mb"
```

Bộ xử lý ưu tiên biến hệ thống, rồi đọc `.env` của thư mục làm việc hoặc thư mục dự án. Nếu file nằm ở vị trí khác, đặt `CICI_ENV_PATH` trong PowerShell hoặc môi trường Windows Service bằng đường dẫn tuyệt đối, ví dụ `D:\mb\.env`. Dùng tên file `.env` khi lưu từ trình soạn thảo Windows.
