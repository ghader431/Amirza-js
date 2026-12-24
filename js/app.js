(function () {
    'use strict';

    const WORDS_URL = 'data/words.json';
    const STORAGE_KEY = 'amirza.saved';
    const SEED_URL = 'data/saved.json';
    const SEED_FLAG = 'amirza.seeded';
    const DEFAULT_COUNT = 500;
    const ONLY_WORDS_ATTEMPTS = 20000;

    const $ = (id) => document.getElementById(id);

    let dictionary = null;          // Set کلمات بامعنی (یک‌بار بارگذاری می‌شود)
    let saved = loadSaved();        // Set کلمات ذخیره‌شده

    /* ---------------- Theme + SweetAlert ---------------- */
    const isLight = () => document.documentElement.getAttribute('data-theme') === 'light';
    const palette = () => isLight()
        ? {background: '#ffffff', color: '#1b2347', cancelButtonColor: '#8a94bd'}
        : {background: '#121a33', color: '#e8ecff', cancelButtonColor: '#3a4470'};

    const Toast = {
        fire: (opts) => Swal.fire(Object.assign({
            toast: true,
            position: 'bottom-left',
            showConfirmButton: false,
            timer: 1800,
            timerProgressBar: true
        }, palette(), opts))
    };

    const dialog = {
        fire: (opts) => Swal.fire(Object.assign({
            confirmButtonColor: '#7c5cff',
            confirmButtonText: 'باشه'
        }, palette(), opts))
    };

    function applyTheme(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        try { localStorage.setItem('theme', theme); } catch (e) {}
        $('theme-toggle').innerHTML = theme === 'light' ? '<i class="fa fa-moon-o"></i>' : '<i class="fa fa-sun-o"></i>';
        $('theme-toggle').title = theme === 'light' ? 'تم تیره' : 'تم روشن';
    }

    /* ---------------- Storage (saved words) ---------------- */
    function loadSaved() {
        try {
            const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
            return new Set(Array.isArray(list) ? list : []);
        } catch (e) {
            return new Set();
        }
    }

    function persistSaved() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(saved)));
        } catch (e) {
            dialog.fire({icon: 'error', title: 'ذخیره در مرورگر ممکن نشد', text: e.message});
        }
    }

    // یک‌بار کلمات ذخیره‌شده‌ی قبلی (خروجی دیتابیس) را به مرورگر منتقل می‌کند
    async function seedSaved() {
        try {
            if (localStorage.getItem(SEED_FLAG)) return;
            const {data} = await axios.get(SEED_URL, {timeout: 30000});
            if (!Array.isArray(data)) return;
            const before = saved.size;
            data.forEach((w) => saved.add(w));
            persistSaved();
            localStorage.setItem(SEED_FLAG, '1');
            Toast.fire({icon: 'success', title: (saved.size - before) + ' کلمه‌ی ذخیره‌شده‌ی قبلی منتقل شد'});
        } catch (e) { /* بدون فایل seed هم برنامه کار می‌کند */ }
    }

    /* ---------------- Dictionary (JSON via axios) ---------------- */
    async function ensureDictionary() {
        if (dictionary) return dictionary;
        const {data} = await axios.get(WORDS_URL, {timeout: 60000});
        dictionary = new Set(data);
        return dictionary;
    }

    /* ---------------- Generator ---------------- */
    // حروف را از یک «استخر» با رعایت تعداد تکرار هر حرف انتخاب می‌کند
    function generateWord(letters, length) {
        const pool = letters.slice();
        const take = Math.min(length, pool.length);
        let word = '';
        for (let i = 0; i < take; i++) {
            const k = Math.floor(Math.random() * pool.length);
            word += pool[k];
            pool[k] = pool[pool.length - 1];
            pool.pop();
        }
        return word;
    }

    function generate(letters, length, count, onlyWords) {
        const found = new Set();
        // اگر ترکیب‌های ممکن کمتر از count باشد، حلقه بی‌نهایت نشود
        const maxAttempts = onlyWords ? count : count * 20;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (!onlyWords && found.size >= count) break;
            const word = generateWord(letters, length);
            if (word === '' || found.has(word)) continue;
            if (onlyWords && !dictionary.has(word) && !saved.has(word)) continue;
            found.add(word);
        }

        const collator = new Intl.Collator('fa');
        const all = Array.from(found).sort((a, b) => collator.compare(a, b));
        // ذخیره‌شده‌ها اول، سپس بقیه؛ هر دو الفبایی
        return all.filter((w) => saved.has(w)).concat(all.filter((w) => !saved.has(w)));
    }

    /* ---------------- Render ---------------- */
    const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

    function wordHtml(word, saveMode) {
        const isSaved = saved.has(word);
        const w = escapeHtml(word);
        const icon = saveMode
            ? `<i class="fa ${isSaved ? 'fa-trash-o del-string text-danger' : 'fa-floppy-o save-string text-info'}" data-str="${w}" title="${isSaved ? 'حذف از ذخیره‌ها' : 'ذخیره کلمه'}"></i>`
            : '';
        return `<div class="chars-div"><div class="chars ${isSaved ? 'bg-success' : ''}">${icon}<span class="chars-text">${w}</span></div></div>`;
    }

    function render(words, saveMode) {
        const box = $('result');
        $('total-count').textContent = words.length;
        $('saved-count').textContent = words.filter((w) => saved.has(w)).length;

        if (!words.length) {
            box.innerHTML = '<div class="empty"><div><i class="fa fa-search"></i><p>نتیجه‌ای یافت نشد.</p></div></div>';
            return;
        }
        box.innerHTML = '<div class="grid" id="grid">' + words.map((w) => wordHtml(w, saveMode)).join('') + '</div>';
        search();
    }

    function updateSavedCount() {
        $('saved-count').textContent = document.querySelectorAll('.chars.bg-success').length;
    }

    async function run() {
        const letters = Array.from($('string').value.replace(/\s+/g, ''));
        if (!letters.length) {
            dialog.fire({icon: 'warning', title: 'حروف وارد نشده', text: 'لطفاً حروف مورد نظر را وارد کنید.'});
            $('string').focus();
            return;
        }

        const length = Math.max(1, parseInt($('length').value, 10) || 5);
        const onlyWords = $('only-words').checked;
        const saveMode = $('save-string').checked;
        const btn = $('show-result');

        btn.disabled = true;
        $('total-count').textContent = '0';
        $('saved-count').textContent = '0';
        $('result').innerHTML = '<div class="empty"><div><div class="spinner"></div><p>در حال ساخت کلمات...</p></div></div>';

        try {
            if (onlyWords) await ensureDictionary();
            // یک فرصت به مرورگر می‌دهیم تا spinner را نشان بدهد
            await new Promise((r) => setTimeout(r, 30));
            render(generate(letters, length, onlyWords ? ONLY_WORDS_ATTEMPTS : DEFAULT_COUNT, onlyWords), saveMode);
        } catch (err) {
            $('result').innerHTML = '';
            dialog.fire({
                icon: 'error',
                title: 'بارگذاری دیکشنری انجام نشد',
                text: 'پروژه باید از طریق سرور (مثلاً Laragon) باز شود، نه مستقیم از فایل. ' + (err.message || '')
            });
        } finally {
            btn.disabled = false;
        }
    }

    /* ---------------- Search (prefix or # pattern) ---------------- */
    function matches(word, filter) {
        const w = Array.from(word);
        const f = Array.from(filter);
        const isWild = (c) => c === '#' || c === '_' || c === '?';

        if (!f.some(isWild)) {
            return word.indexOf(filter) === 0;
        }
        return w.length === f.length && f.every((c, i) => isWild(c) || c === w[i]);
    }

    function search() {
        const filter = $('search').value.trim();
        document.querySelectorAll('.chars-div').forEach((el) => {
            el.hidden = filter !== '' && !matches(el.textContent.trim(), filter);
        });
    }

    /* ---------------- Save / delete ---------------- */
    function swapIcon(icon, isSaved) {
        const card = icon.closest('.chars');
        icon.classList.remove('fa-floppy-o', 'save-string', 'text-info', 'fa-trash-o', 'del-string', 'text-danger');
        if (isSaved) {
            icon.classList.add('fa-trash-o', 'del-string', 'text-danger');
            icon.title = 'حذف از ذخیره‌ها';
            card.classList.add('bg-success');
        } else {
            icon.classList.add('fa-floppy-o', 'save-string', 'text-info');
            icon.title = 'ذخیره کلمه';
            card.classList.remove('bg-success');
        }
        updateSavedCount();
    }

    function saveWord(icon) {
        const str = icon.dataset.str;
        saved.add(str);
        persistSaved();
        swapIcon(icon, true);
        Toast.fire({icon: 'success', title: 'ذخیره شد: ' + str});
    }

    async function deleteWord(icon) {
        const str = icon.dataset.str;
        const answer = await dialog.fire({
            icon: 'question',
            title: 'حذف کلمه؟',
            text: '«' + str + '» از کلمات ذخیره‌شده حذف شود؟',
            showCancelButton: true,
            confirmButtonColor: '#ff5d73',
            confirmButtonText: 'بله، حذف شود',
            cancelButtonText: 'انصراف'
        });
        if (!answer.isConfirmed) return;

        saved.delete(str);
        persistSaved();
        swapIcon(icon, false);
        Toast.fire({icon: 'success', title: 'حذف شد'});
    }

    /* ---------------- Export / import JSON ---------------- */
    function exportSaved() {
        if (!saved.size) {
            dialog.fire({icon: 'info', title: 'کلمه‌ای ذخیره نشده', text: 'ابتدا چند کلمه ذخیره کنید.'});
            return;
        }
        const blob = new Blob([JSON.stringify(Array.from(saved), null, 2)], {type: 'application/json'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'amirza-saved.json';
        a.click();
        URL.revokeObjectURL(a.href);
        Toast.fire({icon: 'success', title: saved.size + ' کلمه خروجی گرفته شد'});
    }

    async function importSaved(file) {
        try {
            const list = JSON.parse(await file.text());
            if (!Array.isArray(list)) throw new Error('فرمت فایل باید آرایه‌ای از کلمات باشد.');
            const before = saved.size;
            list.filter((w) => typeof w === 'string' && w.trim()).forEach((w) => saved.add(w.trim()));
            persistSaved();
            Toast.fire({icon: 'success', title: (saved.size - before) + ' کلمه‌ی جدید اضافه شد'});
        } catch (err) {
            dialog.fire({icon: 'error', title: 'فایل نامعتبر است', text: err.message});
        } finally {
            $('import-file').value = '';
        }
    }

    /* ---------------- Page scroll buttons ---------------- */
    // پرش یک‌صفحه‌ای: ارتفاع صفحه منهای یک ردیف هم‌پوشانی، تا هیچ سطری جا نیفتد
    function pageScroll(direction) {
        const row = document.querySelector('.chars-div:not([hidden])');
        const overlap = (row ? row.offsetHeight : 60) + 10;
        const step = Math.max(window.innerHeight - overlap - 20, 100);
        window.scrollBy({top: direction * step, behavior: 'smooth'});
    }

    function toggleFab() {
        $('fab-group').hidden = !$('grid') || document.documentElement.scrollHeight <= window.innerHeight;
    }

    /* ---------------- Init ---------------- */
    document.addEventListener('DOMContentLoaded', () => {
        applyTheme(isLight() ? 'light' : 'dark');
        seedSaved();
        $('theme-toggle').addEventListener('click', () => applyTheme(isLight() ? 'dark' : 'light'));

        $('page-up').addEventListener('click', () => pageScroll(-1));
        $('page-down').addEventListener('click', () => pageScroll(1));
        $('to-top').addEventListener('click', () => window.scrollTo({top: 0, behavior: 'smooth'}));
        window.addEventListener('scroll', toggleFab, {passive: true});
        window.addEventListener('resize', toggleFab);
        new MutationObserver(toggleFab).observe($('result'), {childList: true, subtree: true, attributes: true, attributeFilter: ['hidden']});

        $('show-result').addEventListener('click', run);
        ['length', 'string'].forEach((id) =>
            $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); }));
        $('search').addEventListener('input', search);

        $('export-saved').addEventListener('click', exportSaved);
        $('import-saved').addEventListener('click', () => $('import-file').click());
        $('import-file').addEventListener('change', (e) => { if (e.target.files[0]) importSaved(e.target.files[0]); });

        $('result').addEventListener('click', (e) => {
            const icon = e.target.closest('i.save-string, i.del-string');
            if (!icon) return;
            icon.classList.contains('save-string') ? saveWord(icon) : deleteWord(icon);
        });
    });
})();
