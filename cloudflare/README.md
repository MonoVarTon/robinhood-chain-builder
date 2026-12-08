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
