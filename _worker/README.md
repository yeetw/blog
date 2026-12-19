# 部落格留言

文章用 Jekyll 的 `page.url` 區分討論串。表單只收暱稱和內容，暱稱可以留白。新留言送出後立即公開。修改文章的永久網址時，記得同步更新 D1 的 `comments.post`。單篇文章可在 front matter 設定 `comments: false`。

## 管理留言

1. 到 Worker 網址的 `/admin`，輸入管理密碼。預覽版使用本機 `.dev.vars` 的 `ADMIN_TOKEN` 值，正式版使用 Cloudflare 的同名密鑰。密碼僅在頁面開啟期間保留，重整或登出後需重新輸入。
2. 登入後會列出所有文章的留言，最新的排在最上方。按「重新整理」取得最新留言。舊版留下的非公開留言會標示「僅管理員可見」。
3. 找到要移除的留言，按「刪除留言」並確認。刪除後無法復原，若有舊版作者回覆也會一併移除。

## 在信任的區網預覽

下列指令從部落格根目錄開始。將 IP 換成這台電腦的區網 IPv4。預覽使用 HTTP，請勿使用正式管理密碼。

```sh
cd _worker
npm ci
npm run migrate:local
IP=192.168.1.2
if [ ! -f .dev.vars ]; then
  (umask 077
   printf 'ADMIN_TOKEN=%s\nBLOG_ORIGIN=http://%s:4001\n' "$(openssl rand -hex 32)" "$IP" > .dev.vars)
fi
npm run dev -- --ip "$IP" --port 8787
```

如果 IP 或埠號改變，也要更新 `.dev.vars` 中的 `BLOG_ORIGIN`。只在信任的 HTTP 區網預覽時，可在此檔案加入 `LOCAL_PREVIEW=1`，將 `ADMIN_TOKEN` 設為四位數字並保留開頭的零。正式站仍需至少 32 字元的獨立密碼。

在第二個終端機從部落格根目錄執行以下指令。

```sh
IP=192.168.1.2
CONFIG=$(mktemp)
printf 'comments_api: "http://%s:8787"\n' "$IP" > "$CONFIG"
bundle exec jekyll serve --host "$IP" --port 4001 --config "_config.yml,$CONFIG"
```

打開 `http://區網IP:4001/ipass-money/#comments` 留言，到 `http://區網IP:8787/admin` 管理或刪除留言。預覽留言保存在本機 `.wrangler`。在 `_worker` 執行 `npm test` 會使用獨立的暫存資料庫。

## 更新正式站

正式站已綁定 `yee-blog-comments` 資料庫。GitHub Pages 發布 Jekyll 網站，Worker 要另外部署。本機預覽使用獨立的資料庫，預覽留言不會上傳。

1. 在 `_worker` 執行 `npm ci`、`npm test` 及 `npx wrangler whoami`。若尚未登入，執行 `npx wrangler login --use-keyring --scopes account:read user:read workers_scripts:write d1:write`。
2. 如果有新的資料表變更，先檢查 SQL，再執行 `npx wrangler d1 migrations apply DB --remote`。用 `npm run deploy` 更新 Worker。
3. 如需更換管理密碼，產生並保存至少 32 字元的獨立隨機密碼，執行 `npx wrangler secret put ADMIN_TOKEN` 後在提示中輸入。不要將密碼寫入網站、Git、網址或前端 JavaScript。
4. 確認 Worker 的 `/admin` 能登入，並檢查文章底部留言區。根目錄 `_config.yml` 的 `comments_api` 指向正式 Worker，設為空字串並重新發布即可隱藏全站的留言區。
