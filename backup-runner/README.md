# Единый бэкап и полное восстановление Delve (Firestore + Firebase Auth)

Инструменты в этой папке позволяют:
1. Делать **единый полный бэкап всего сервиса** в один `.zip`-архив (или папку) — с мирами, картинками, новостями, играми, комнатами, инструментами, секретами и пользователями Firebase Auth.
2. **Полностью восстановить весь сервис** на новом Google-аккаунте / Firebase-проекте одной командой (`restore.mjs`) с сохранением всех ID и UID пользователей.
3. Вести **ежесуточный инкрементальный автобэкап** в приватный git-репозиторий через GitHub Actions.

## Структура полного бэкапа

```
backups/
  <worldId>/
    manifest.json          описание мира (совместимо с импортом одного мира в браузере)
    world.json             документ worlds/<worldId> (название, настройки, темы, кастомные типы)
    data/<коллекция>.json  все подколлекции: entities, bodies, secrets, posts, relations, comments,
                           members, invites, bans, joinRequests, pf2eNpcs, maps, calendars, …
    data/users.json        справочная копия профилей участников (при restore.mjs пропускается)
    images/<id>.<ext>      изображения мира, собранные из imageChunks
platform/
  manifest.json            сводка платформенных данных
  users/
    users.json             все профили пользователей (users/<uid>)
    <uid>/<подколл>.json   наборы характеристик (statSets), персонажи PF2e (pf2eCharacters) и др.
  campaigns/<cid>/
    campaign.json          игра (campaigns/<cid>)
    data/<подколл>.json    participants, sessions, invites, applications
  rooms/<rid>/
    room.json              музыкальная комната (rooms/<rid>)
    data/<подколл>.json    tracks, playlists, messages (эфемерные listeners пропускаются)
  data/<коллекция>.json    profiles, service, serviceBans, serviceNews, serviceImages и др.
  service-images/<id>.<ext> картинки новостей, собранные из serviceImageChunks
  secrets/
    serviceSecrets.json    секреты сервиса (токен Telegram-бота и т. д., только с --include-secrets / --full)
  auth/
    users.json             аккаунты Firebase Auth с исходными UID (только с --include-auth / --full)
    hash-config.json       опциональные параметры SCRYPT для переноса паролей email+password
```

---

## Полный переезд на другой Google-аккаунт (единый бэкап → импорт)

### 1. Сделать единый полный бэкап со старого проекта

1. В старом проекте: *Firebase Console → ⚙ Настройки проекта → Сервисные аккаунты → Создать закрытый ключ* (`old-sa.json`).
2. *(Необязательно, если есть пользователи со входом по почте и паролю и вы хотите сохранить их пароли без сброса)*:
   В старом проекте: *Authentication → Users → ⋮ → Password hash parameters*, скопируйте текст `hash_config { ... }` и сохраните в файл `hash.txt`.
   *(Для пользователей со входом через Google этот шаг не нужен — их аккаунты и UID переносятся автоматически.)*
3. Установите зависимости один раз и создайте единый архив:

**Windows (PowerShell):**
```powershell
cd backup-runner
npm install
$env:FIREBASE_SA = Get-Content ..\old-sa.json -Raw
node backup.mjs --full --zip ..\delve-full-backup.zip
# С сохранением паролей email+password:
# node backup.mjs --full --auth-hash-config ..\hash.txt --zip ..\delve-full-backup.zip
```

**Linux / macOS (Bash):**
```bash
cd backup-runner
npm install
FIREBASE_SA="$(cat ../old-sa.json)" node backup.mjs --full --zip ../delve-full-backup.zip
# С сохранением паролей email+password:
# FIREBASE_SA="$(cat ../old-sa.json)" node backup.mjs --full --auth-hash-config ../hash.txt --zip ../delve-full-backup.zip
```

На выходе получится один файл **`delve-full-backup.zip`** (храните его строго приватно: внутри секреты мастеров, токены и аккаунты).

### 2. Подготовить новый Firebase-проект на новом Google-аккаунте

1. Создайте проект в Firebase Console под новым Google-аккаунтом.
2. Включите **Cloud Firestore** (регион `eur3`, либо другой удобный).
3. Включите **Authentication**:
   - Провайдеры входа: **Google** и **Email/Password**.
   - *Authentication → Settings → Authorized domains*: добавьте домен сайта (например `solarvonbro.github.io`).
4. Зарегистрируйте **Web App** (скопируйте новый `firebaseConfig`).
5. Создайте приватный ключ сервисного аккаунта нового проекта (`new-sa.json`).
6. В корне репозитория обновите [.firebaserc](../.firebaserc) на новый `projectId` и разверните правила + индексы:
   ```bash
   firebase logout
   firebase login
   npm run deploy:rules
   ```
   *(Дождитесь в Firebase Console, пока индексы Firestore перейдут в статус Enabled.)*

### 3. Проверить и восстановить весь сервис из единого архива

Сначала проверьте архив и объём записей в режиме `--dry-run` (ничего не записывает в Firebase):
```powershell
cd backup-runner
node restore.mjs --from ..\delve-full-backup.zip --dry-run
```

Затем запустите полное восстановление в новый проект (флаг `--confirm-project` обязателен и защищает от случайной записи не в тот проект):

**Windows (PowerShell):**
```powershell
$env:FIREBASE_SA = Get-Content ..\new-sa.json -Raw
node restore.mjs --from ..\delve-full-backup.zip --confirm-project <NEW_PROJECT_ID>
```

**Linux / macOS (Bash):**
```bash
FIREBASE_SA="$(cat ../new-sa.json)" node restore.mjs --from ../delve-full-backup.zip --confirm-project <NEW_PROJECT_ID>
```

> **Если база больше дневного лимита бесплатного тарифа Spark (20 000 записей/сутки):**
> `restore.mjs` автоматически сохраняет чекпоинт (`.restore-state-<projectId>.json`) после каждого батча.
> Если упереться в лимит (или задать `--max-writes 18000`), скрипт аккуратно остановится. На следующий день
> достаточно выполнить **ту же самую команду** — все уже записанные документы и пользователи будут пропущены
> с 0 лишних чтений и записей. Либо на время переезда можно включить Blaze (100 000 записей стоят ~$0.18).

> **Полезные флаги `restore.mjs`:**
> - `--from <папка или .zip>` — принимает как единый `.zip`, так и распакованную папку с `backups/` и `platform/` (например, клон репозитория автобэкапов).
> - `--auth-hash-config <файл>` — параметры SCRYPT (если не были вложены при бэкапе).
> - `--state <файл.json>` — свой путь к файлу чекпоинта.
> - `--max-writes <N>` — ограничить число записей за один прогон.
> - `--only auth,worlds,users,campaigns,rooms,top,secrets` — восстановить только выбранные части.
> - `--world <worldId>` — восстановить только один мир.

### 4. Переключить сайт, Foundry VTT и автобэкап на новый проект

1. Обновите `src/firebaseConfig.ts` на конфиг нового Web App *(клиентский кэш IndexedDB автоматически изолируется по `projectId`, старый кэш не помешает)*.
2. Если используется модуль Foundry VTT: обновите `apiKey` и `projectId` в `foundry-module/dezremon-wiki-sync/scripts/constants.mjs`, поднимите версию в `module.json` и выполните `npm run pack:foundry`. Мастерам нужно будет заново скопировать ключ подключения в *Настройки мира → Foundry VTT*.
3. Если вы хотите заходить админом под новым UID (а не под старым аккаунтом, который перенёсся в Auth): добавьте новый UID в `firestore.rules` (`isAdmin()`), `src/data/admin.ts` (`ADMIN_UIDS`) и `constants.mjs`, затем заново выполните `npm run deploy:rules`.
4. Проверьте `npm run build` и запушьте в `main` — GitHub Pages опубликует сайт на новом проекте.
5. В приватном репозитории автобэкапов обновите секрет `FIREBASE_SA` на ключ нового проекта.
6. Удалите локальные файлы `old-sa.json`, `new-sa.json`, `hash.txt` после проверки.

---

## Ежедневный автобэкап в приватный GitHub-репозиторий

Файлы перезаписываются только при реальных изменениях, а неизменяемые картинки (`images/` и `service-images/`) скачиваются один раз, поэтому ежедневные коммиты компактны и тратят минимум чтений.

1. Создайте **приватный** репозиторий на GitHub (например `delve-backups`).
2. Скопируйте в него папку `backup-runner/` целиком (`package.json`, `backup.mjs`, `restore.mjs`, `zip-backup.mjs`), а `backup-runner/workflow.yml` положите как `.github/workflows/backup.yml`.
3. Добавьте в *Settings → Secrets and variables → Actions*:
   - **Secret** `FIREBASE_SA` — полный JSON ключа сервисного аккаунта.
   - *(По желанию, чтобы ежедневный репозиторий тоже подходил для полного переезда)*:
     - **Variable** `BACKUP_INCLUDE_AUTH` = `1` (выгружать пользователей Firebase Auth);
     - **Variable** `BACKUP_INCLUDE_SECRETS` = `1` (выгружать `serviceSecrets`);
     - **Secret** `FIREBASE_AUTH_HASH_CONFIG` — параметры SCRYPT из Firebase Console.
4. Запустите *Actions → Firestore backup → Run workflow* для первой выгрузки. Дальше бэкап будет идти автоматически каждый день в 02:23 UTC.

Чтобы восстановить сервис из репозитория автобэкапов, достаточно склонировать его и выполнить:
```bash
FIREBASE_SA="$(cat new-sa.json)" node backup-runner/restore.mjs --from . --confirm-project <NEW_PROJECT_ID>
```

Чтобы упаковать **один мир** для браузерного восстановления (*Мир → Резервные копии → Восстановление*) или **весь бэкап** в единый `.zip`:
```bash
node backup-runner/zip-backup.mjs backups/<worldId>        # один мир для браузера
node backup-runner/zip-backup.mjs . delve-full-backup.zip  # весь сервис в один ZIP
```

---

## Безопасность

- Ключ `FIREBASE_SA` даёт **полный доступ** ко всему Firebase-проекту в обход правил безопасности. Никогда не коммитьте его в репозиторий и храните только в GitHub Secrets или локально на время миграции.
- Полный бэкап содержит секреты мастеров, почты пользователей, токены (при `--include-secrets`) и данные Auth (при `--include-auth`) — храните его только в приватном репозитории или зашифрованном хранилище.
