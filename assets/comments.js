(() => {
  const section = document.querySelector('#comments');
  const { api, post } = section.dataset;
  const endpoint = new URL('/comments', api);
  endpoint.searchParams.set('post', post);
  const form = section.querySelector('form');
  const message = form.elements.message;
  const submit = form.querySelector('button');
  const status = form.querySelector('[role=status]');
  const list = section.querySelector('#comment-list');
  const more = section.querySelector('#comment-more');
  const dateTime = new Intl.DateTimeFormat('zh-TW', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Taipei'
  });

  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function entry(name, text, timestamp, isReply = false) {
    const item = document.createElement('div');
    item.className = isReply ? 'comment-reply' : 'comment-entry';
    const heading = document.createElement('div');
    heading.className = 'comment-meta';
    const author = element('strong', name || '匿名');
    if (isReply) author.append(element('small', '作者'));
    const time = element('time', dateTime.format(new Date(timestamp)));
    time.dateTime = timestamp;
    heading.append(author, time);
    item.append(heading, element('p', text));
    return item;
  }

  let cursor;
  let currentLoad;
  async function load(reset = false) {
    currentLoad?.abort();
    const controller = currentLoad = new AbortController();
    const url = new URL(endpoint);
    if (!reset && cursor) url.searchParams.set('before', cursor);
    more.disabled = true;
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error();
      const { comments, next } = await response.json();
      if (reset) list.replaceChildren();
      for (const comment of comments) {
        const item = entry(comment.nickname, comment.message, comment.created);
        if (comment.reply) item.append(entry('yee', comment.reply, comment.replied, true));
        list.append(item);
      }
      cursor = next;
      more.textContent = '載入更多留言';
      more.hidden = !next;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (reset) cursor = null;
      more.textContent = '無法載入留言，點此重試';
      more.hidden = false;
    } finally {
      if (!controller.signal.aborted) more.disabled = false;
    }
  }

  more.addEventListener('click', () => load(!cursor));
  form.hidden = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!message.value.trim()) {
      status.textContent = '請先寫下留言。';
      message.focus();
      return;
    }
    const body = JSON.stringify(Object.fromEntries(new FormData(form)));
    submit.disabled = true;
    submit.textContent = '送出中…';
    message.readOnly = form.elements.nickname.readOnly = true;
    status.textContent = '';
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body
      });
      const result = await response.json();
      if (!response.ok) {
        status.textContent = result.error || '留言未送出，請稍後再試。';
        return;
      }
      form.reset();
      status.textContent = '留言已公開。';
      await load(true);
    } catch {
      status.textContent = '無法確認是否送出，請檢查連線後重新整理。';
    } finally {
      message.readOnly = form.elements.nickname.readOnly = false;
      submit.disabled = false;
      submit.textContent = '送出留言';
    }
  });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      load(true);
    }, { rootMargin: '400px' });
    observer.observe(section);
  } else {
    load(true);
  }
})();
