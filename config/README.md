# Cấu hình worker thanh toán CiCi

`src/main.ts` đọc cấu hình một lần, chạy đồng thời các gateway MB và VCB nguồn file đang bật, và giữ lệnh nhập file `--history`.

| Thư mục | Nội dung |
| --- | --- |
| `src/banks/mb/` | Worker MB, xử lý lịch sử và chuẩn hóa giao dịch |
| `src/banks/vcb/` | Worker VCB, đọc lịch sử JSON và chuẩn hóa giao dịch |
| `src/history/` | Đọc file, định dạng bảng và điều phối các đầu ra khi nhập lịch sử |
| `src/config/` | Đọc cấu hình gateway từ YAML và biến môi trường |
| `src/delivery/` | Gửi webhook, Telegram, Discord và ghi nhận các lần gửi thành công |
| `src/tools/` | Lệnh xem trước và nhập file giao dịch từ terminal |

MB và VCB đều có `worker.ts`, `history.ts` và `payment.ts`. Các lệnh hiện có tiếp tục dùng cùng tham số và file cấu hình.

## Nâng cấp MB hiện có

Giữ lệnh chạy của Windows Service và các biến `CICI_MB_ACCOUNT_NUMBER`, `CICI_MB_PAYMENT_URL`, `CICI_MB_PAYMENT_TOKEN`. Cài phụ thuộc từ lockfile bằng `npm ci`. Khi chưa có file cấu hình mới, worker đọc ba biến này theo cách cũ.

## Cấu hình worker MB hiện tại

1. Sao chép `banks.example.yml` thành `banks.yml` trong thư mục `config` và đặt `outputs.webhook: true` để dùng worker hiện tại. Có thể đặt `CICI_BANK_CONFIG_PATH` là đường dẫn tuyệt đối tới file, nhất là khi Windows Service chạy với thư mục làm việc khác.
2. Trong `gateways`, `accountEnv` trỏ tới biến giữ số tài khoản nhận. `webhook` là tên mục tương ứng trong `webhooks`.
3. Trong `webhooks`, `urlEnv` và `tokenEnv` trỏ tới biến giữ URL CiCi và token. Lưu giá trị thật trong môi trường của dịch vụ hoặc file `.env` cục bộ. Giữ nguyên các chữ số 0 ở đầu số tài khoản.

`outputs.console: true` in bảng giao dịch khi worker đã nhận kết quả. Bảng chỉ hiển thị bốn số cuối của tài khoản. Mặc định worker ẩn bảng. Với `outputs.webhook: false`, dùng `main.ts --history` để in dữ liệu từ file JSON đã có.

Main chạy mọi gateway MBBANK hợp lệ và VCBBANK có source: file. Mỗi gateway nhận cấu hình riêng. Gateway lỗi không làm dừng các gateway khác. Không khởi động gateway VCB trực tiếp ngân hàng.

Worker CiCi gửi tới đường dẫn `/api/mb/payment` qua HTTPS hoặc HTTP loopback nếu cùng máy CiCi Server. Với CA nội bộ, đặt `NODE_EXTRA_CA_CERTS` trong môi trường dịch vụ trước lúc Node khởi động. CiCi chịu trách nhiệm chống cộng ví hoặc thanh toán trùng. Khi gửi lặp, worker giữ nguyên mã giao dịch.

Khi worker đang chạy, có thể bật `outputs.telegram` hoặc `outputs.discord` để gửi thông báo cho giao dịch tiền vào sau bước xử lý CiCi. Cấu hình bot và sổ chống gửi trùng dùng chung với chế độ đọc file ở bên dưới. Nếu cấu hình bot thiếu, worker báo lỗi của bot và vẫn đối soát qua CiCi.

Chạy `npm run test:payments` để kiểm tra cấu hình, định dạng giao dịch và phản hồi webhook với đầu nhận loopback thử nghiệm.

## Xem lịch sử MB trên console

Lệnh xem trước chỉ cần Node.js để đọc file cục bộ và chạy riêng với worker thanh toán. Mở PowerShell trong thư mục dự án.

```powershell
npm.cmd run preview:mb
npm.cmd run preview:mb -- "D:\bank\mb-history.json"
```

Lệnh đầu in giao dịch mẫu. Lệnh thứ hai đọc file JSON giao dịch đã có, dạng mảng hoặc `{"transactions":[...]}`. Mỗi dòng có thể chứa `transactionDate`, `accountNumber`, `refNo`, `creditAmount`, `debitAmount` và `transactionDesc`. Console hiển thị bốn số cuối của tài khoản. Lệnh xem trước dùng được khi chưa cấu hình webhook.

## Chọn đầu ra khi xử lý file giao dịch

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
  telegram: false
  discord: false
```

- `console: true` in bảng lịch sử. `console: false` ẩn bảng.
- `webhook: false` bỏ qua việc đọc URL, token và tài khoản dành cho webhook. Nếu cả bốn đầu ra đều tắt, chương trình bỏ qua file giao dịch.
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

### Thông báo Telegram và Discord

Đặt `telegram: true` hoặc `discord: true` trong `outputs`. Có thể tắt ba đầu ra còn lại. Gateway chỉ cần trỏ tới tên bot của đầu ra đã bật trong khối `bots`. Ví dụ sau chỉ bật Telegram.

```yaml
outputs:
  console: false
  webhook: false
  telegram: true
  discord: false
gateways:
  mb_bank_1:
    type: MBBANK
    enabled: true
    telegram: telegram_staff
bots:
  telegram_staff:
    tokenEnv: CICI_TELEGRAM_BOT_TOKEN
    chatIdEnv: CICI_TELEGRAM_CHAT_ID
```

Với Discord, dùng `outputs.discord: true`, trỏ `gateways.mb_bank_1.discord` tới mục bot và khai báo `tokenEnv` cùng `channelIdEnv` như trong `banks.example.yml`. ID và token lấy từ `.env`. Bot cần quyền gửi tin trong chat hoặc kênh đã chọn.

Có thể khai báo `outputs` riêng trong gateway để ghi đè từng cờ của cấu hình chung. Chọn gateway VCB bằng tham số `--gateway` khi xử lý file. TPBank có thể được giữ ở trạng thái tắt.

Bot gửi giao dịch tiền vào hợp lệ, hiển thị số tiền, mã giao dịch, thời gian và bốn số cuối của tài khoản. Chương trình dùng sổ `.bot-deliveries/receipts.log` để bỏ qua các giao dịch đã được bot xác nhận ở từng chat hoặc kênh. Có thể đặt đường dẫn khác qua `CICI_BOT_RECEIPTS_PATH`. Nếu tiến trình bị dừng cưỡng bức và còn file `.lock`, chỉ xóa file khóa sau khi xác nhận tiến trình đã dừng.

## Đọc file lịch sử VCB

Worker VCB dùng `getTransactionsHistory()` trong `src/banks/vcb/history.ts` để đọc file. Worker VCB dùng bộ chuẩn hóa dữ liệu file độc lập, không import lớp VCB thử nghiệm và không đăng nhập ngân hàng.

1. Trong `config/banks.yml`, thêm mục `vcb_bank_1` từ file mẫu và đặt `enabled: true`. `source: file` cho phép lưu mục VCB cùng cấu hình worker MB.
2. Đặt `CICI_VCB_ACCOUNT_NUMBER` trong `.env` để gắn các bản ghi VCB gốc với tài khoản nhận. Giữ số 0 đầu tài khoản. Nếu chỉ nhập bản ghi đã chuẩn hóa có `account_receiver`, có thể lược bỏ `accountEnv` khỏi gateway.
3. Chọn đầu ra trong `outputs` của gateway, ví dụ chỉ bật `console`. Khi bật webhook, đặt URL và token của đầu nhận VCB trong `.env`. Đường dẫn nhận VCB của CiCi là `/api/vcb/payment`.

```powershell
npx.cmd tsx .\src\main.ts --history "D:\mb\vcb-history.json" --gateway vcb_bank_1
```

Worker trong `src/banks/vcb/worker.ts` kiểm tra file ngay khi khởi động, sau đó chờ theo `intervalSec` (mặc định 60 giây). Main dùng các gateway VCB nguồn file đang bật; khai báo `historyPath` cho từng gateway.

```powershell
npm.cmd run worker:vcb
```

Worker xử lý khi file thay đổi hoặc vòng trước còn đầu ra lỗi. Webhook của worker và các bot lưu lần gửi đã được xác nhận theo từng đầu nhận trong sổ dùng chung. Giữ các giao dịch chưa gửi xong trong file cho đến khi đầu nhận xác nhận. Dùng `Ctrl+C` để dừng worker.

Nếu chỉ muốn xử lý file một lần, dùng lệnh `main.ts --history` và `--gateway` ở trên. Worker định kỳ nhận cấu hình từ Main, không nhận tham số đường dẫn.

Bộ nhập nhận mảng giao dịch hoặc đối tượng chứa mảng `transactions`. Ví dụ sau dùng tên trường của Payment Service.

```json
{
  "transactions": [{
    "CD": "+",
    "Reference": "DEMO-001",
    "Amount": "15,000",
    "Description": "Giao dịch mẫu",
    "PostingDate": "2026-12-06",
    "PostingTime": "083000",
    "curCode": "VND"
  }]
}
```

Bộ nhập xử lý giao dịch tiền vào, lấy giờ phát sinh theo giờ Việt Nam và đặt mã gốc thành `vcbbank-DEMO-001`. Với mảng `payments` đã chuẩn hóa, bộ nhập giữ nguyên `transaction_id` của bản ghi `gate: "VCBBANK"`. [Payment Service](https://gitlab.com/nhayhoc/payment-service)


## Chạy tập trung

```powershell
pnpm exec tsx .\src\main.ts
```

Main đọc YAML và .env đúng một lần. Không có YAML thì giữ các biến MB cũ. Để chạy nhiều tài khoản MB, tạo các gateway có tên khác nhau và trỏ accountEnv, usernameEnv, passwordEnv tới biến môi trường riêng. Không cấu hình trùng tài khoản. Mỗi gateway có intervalSec riêng (mặc định 60). Các đầu ra được kế thừa từ outputs và có thể ghi đè theo gateway. VCB chỉ hỗ trợ source: file với historyPath. Nếu gateway lỗi cấu hình hoặc chưa có worker được hỗ trợ, main ghi lỗi riêng và vẫn khởi động các gateway hợp lệ. Ctrl+C dừng các vòng lặp. Các entrypoint mb-payment-worker.ts và vcb-payment-worker.ts vẫn chạy theo từng loại nếu cần; không chạy trùng với main.

Kiểm tra cấu hình mà không khởi động worker hoặc kết nối ngân hàng:

```powershell
pnpm exec tsx .\src\main.ts --check-config
```

Các entrypoint worker riêng không nhận tham số. `worker:vcb` dùng `historyPath` của gateway trong YAML.

## Worker dùng chung

`src/banks/worker.ts` quản lý vòng lặp, chu kỳ, console, kiểm tra ngân hàng/tài khoản và thông báo. MB và VCB nhận cấu hình đã được Main kiểm tra qua `BaseGatewayJob`; mỗi worker có adapter đọc giao dịch và gửi webhook riêng, bảo toàn cơ chế chống trùng hiện có. VCB vẫn dùng dữ liệu giao dịch từ file; thay đổi này không bổ sung xác thực ngân hàng trực tiếp. Không chỉnh sửa `MB.ts`, `VCB.ts` hay `encrypt.ts`.
