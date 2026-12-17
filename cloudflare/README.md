# Robinhood Chain Builder — Cloudflare Worker beta

**Текущий статус: deployed public beta.** Worker доступен на `https://scan.369aether.net/`; live testnet smoke уже выполнен через `/api/scan`. Модель этого этапа: бесплатный ограниченный evidence summary и полный JSON/Markdown report за `$29.00` после подтверждения invoice.

## Что сейчас лежит в подпроекте

- `src/index.ts` — отдельный Worker `fetch(Request)`: статические assets, `/api/status`, `/api/scan`, invoices, payment verification и paid report retrieval; `/api/scan` возвращает только Free summary, полный report хранится в D1 до оплаты.
- `src/ai-review.ts` — опциональная evidence-only AI интерпретация. Секрет/endpoint/model не заданы, поэтому AI сейчас **не подключён**; скан остаётся доступен без AI.
- `public/scan.html`, `public/styles.css`, `public/worker-app.js`, `public/privacy.html` — отдельная светлая beta-страница, клиент и privacy-документ. Сборка обновляет только общий 369 Aether favicon и не перезаписывает эти Worker assets локальной страницей alpha.
- Существующее Node-приложение в корне проекта не изменено. Ручная вместимость закрытой локальной alpha остаётся там, где была.

## Квота: Cloudflare против ошибочного ограничения

В Worker **нет пользовательского или глобального лимита в 10 сканов и нет окна 30 дней**. Предыдущий код содержал такой запрет из-за моей ошибки: ручную вместимость закрытой alpha локального приложения нельзя было переносить в публичную версию. В Worker удалены cap, D1 binding, ledger writes и retention sweeps.

Cloudflare Free — отдельные account/platform quotas, а не «10 сканов». В документации Cloudflare, проверенной 05.12.2026, для Free указаны 100,000 Worker requests/day и 10 ms CPU time/invocation. Это **не означает 100,000 завершённых сканов**: общий дневной счётчик относится к аккаунту, а Worker получает отдельные запросы страницы/assets/API; внешний RPC может отказать, а CPU для реального bytecode пока не измерен. Worker не знает остаток account-level quota и не обещает конкретное число успешных scans. Источник: <https://developers.cloudflare.com/workers/platform/pricing/>.

## Как устроен скан и entitlement

Скан проверяет chain ID, фиксирует блок, читает deployed bytecode, считает runtime digest, ищет небольшой заранее заданный набор selectors, читает три EIP-1967 storage slots и формирует bounded analysis. Free response показывает только snapshot, bytecode/hash и выбранные proxy slots. Полный report с остальными evidence, CFG, simulations, metadata, audit-style checks и JSON/Markdown сохраняется в D1 и выдаётся через authorized `/api/reports/:scanId` после exact `$29.00` payment verification. Free scan кошелька не требует; paid flow использует wallet-signed EIP-1193 transaction.

Отчёт различает `confirmed`, `not_detected` и `unknown`, указывает метод, уверенность и ограничения. Ни найденный selector, ни отсутствие selector сами по себе не доказывают эксплуатационный путь или безопасность контракта.

## AI: что подключено и что нет

Код принимает `AI_REVIEW_ENDPOINT`, `AI_REVIEW_MODEL` и secret `AI_REVIEW_API_KEY`. Endpoint должен быть публичным HTTPS OpenAI-compatible Chat Completions API; ключ — только через секрет Worker, не в TOML и не в коде. Пока эти настройки не заданы; фактического AI-провайдера/model в этом подпроекте нет.

При включении AI получит только сеть, snapshot block и выбранные краткие evidence fields (ID, категория, status, title, explanation, method, confidence). Контрактный адрес, raw bytecode, raw storage values и контакты не отправляются. AI может пояснить уже полученные сигналы с цитированием их ID; он **не расширяет scan и не анализирует непереданный код**. Ссылка на отсутствующий evidence ID отклоняется, failure/timeout оставляет deterministic report без AI и отображает заметный статус.

Оплата AI зависит от выбранного провайдера/model; кода для provider spend cap здесь нет. До включения надо выбрать endpoint/model, проверить их retention и настроить лимит расходов у провайдера. Секреты сейчас не задавались.

## Локальные проверки

Из `cloudflare/` можно выполнить установленные в корне Node-инструменты напрямую:

```powershell
node scripts/build-assets.mjs
node ..\node_modules\typescript\bin\tsc --noEmit
node ..\node_modules\tsx\dist\cli.mjs --test tests\worker.test.ts tests\ai-review.test.ts
node --check public\worker-app.js
```

Wrangler 4.50.0 установлен в подпроекте и используется через `node node_modules/wrangler/bin/wrangler.js`. Production deployment и live RPC scan уже проверены.

## Release gates

После entitlement release остаются обычные эксплуатационные проверки: Wrangler local-runtime smoke, измерение CPU, обработка отказов, rollback и мониторинг payment/refund edge cases. Public beta hostname: `scan.369aether.net`.

Ничего удалённо не создавать и не менять в Cloudflare, DNS, GitHub или сообществах без отдельной проверки и подтверждения точного действия. `@` и `www` домена не трогать.


## D1 · исходная схема и обновление

Для тестов используйте Node 24 LTS с поддержкой node:sqlite. С Wrangler 4.50.0 на Node 26.1 наблюдалась ошибка закрытия FileHandle при чтении SQL. Из каталога cloudflare запустите npm test. Тесты используют временную SQLite в памяти и синтетические данные.

### Пустая локальная база

Только для нового пустого каталога состояния. payment-schema.sql создаёт исходные reports и invoices до 0002. Файл payment-schema-migration-v2.sql здесь не нужен. Повторно запускайте только migrations apply, Wrangler хранит уже применённые имена в d1_migrations.

```powershell
$state = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
./node_modules/.bin/wrangler.cmd d1 execute PAYMENTS --local --persist-to $state --file payment-schema.sql
if ($LASTEXITCODE) { throw 'Baseline failed' }
./node_modules/.bin/wrangler.cmd d1 migrations apply PAYMENTS --local --persist-to $state
```

### Существующая база

Сначала сверить sqlite_master, d1_migrations и PRAGMA table_info(invoices) на изолированной копии. Зафиксировать резерв, число счетов по активам и связи с отчётами. При неизвестной схеме, частично созданных столбцах, несоответствии журнала или CHECK, запрещающем ETH либо USDG, остановиться. Не переименовывать старые счета и не отмечать миграции применёнными вручную.

- До v2, нет обоих scan_id и report_hash. Выполнить payment-schema-migration-v2.sql один раз. Дальше использовать журнал нумерованных миграций.
- Оба столбца существуют. Пропустить оба исходных SQL-файла. Если token_contract уже существует, а 0002 не отмечена, требуется отдельное согласование схемы. Повторный ALTER недопустим.
- Если 0001–0003 уже применены, следующий шаг — только 0004. Она запрещает вставку счетов с другими активами и смену актива существующего счёта. Старые строки сохраняются, обновление их статуса остаётся возможным. Различия старой схемы (nullable scan_id и report_hash) сохраняются. Не выдавать доступ по старому счёту без проверенной привязки.
- Проверить количество строк, значения старых полей, индексы, PRAGMA foreign_key_check, PRAGMA integrity_check и повторный migrations apply. Для новой базы нужны ETH и USDG. Для теста обновления использовать tests/fixtures/legacy-invoices.sql только в одноразовом хранилище. В боевую базу тестовые записи не вносить.

Порядок D1 описан в [документации Cloudflare](https://developers.cloudflare.com/d1/reference/migrations/). Публикация исходников не применяет SQL к рабочей базе.
