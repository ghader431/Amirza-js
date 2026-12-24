(function () {
    'use strict';

    const WORDS_URL = 'data/words.json';
    const STORAGE_KEY = 'amirza.saved';
    const SEED_URL = 'data/saved.json';
    const SEED_FLAG = 'amirza.seeded';
    const DEFAULT_COUNT = 500;
    const MAX_DICT_LENGTH = 12;

    /**
     * نگاشت ۳۲ حرف اصلی فارسی به بیت‌های ۰ تا ۳۱ برای پیش‌فیلتر سریع بیتی (Bitmask)
     * «آ» روی بیت ۰ (مشترک با «ا») قرار می‌گیرد تا هیچ کلمه‌ای به اشتباه رد نشود.
     */
    const LETTER_BITS = {
        'ا': 0, 'آ': 0, 'ب': 1, 'پ': 2, 'ت': 3, 'ث': 4,
        'ج': 5, 'چ': 6, 'ح': 7, 'خ': 8, 'د': 9, 'ذ': 10,
        'ر': 11, 'ز': 12, 'ژ': 13, 'س': 14, 'ش': 15, 'ص': 16,
        'ض': 17, 'ط': 18, 'ظ': 19, 'ع': 20, 'غ': 21, 'ف': 22,
        'ق': 23, 'ک': 24, 'گ': 25, 'ل': 26, 'م': 27, 'ن': 28,
        'و': 29, 'ه': 30, 'ی': 31
    };

    const $ = (id) => document.getElementById(id);
    const collator = new Intl.Collator('fa');

    let dictByLength = null;        // Map<length, { words: string[], masks: Uint32Array }>
    let saved = loadSaved();        // Set کلمات ذخیره‌شده

    /* ---------------- Persian Normalization ---------------- */
    function normalizePersian(text, foldAlef = false) {
        let out = String(text || '')
            .replace(/[\s\u200C\u200B\uFEFF]+/g, '')
            .replace(/[يیى]/g, 'ی')
            .replace(/[كک]/g, 'ک')
            .replace(/ة/g, 'ه')
            .replace(/[أإٱ]/g, 'ا');
        if (foldAlef) {
            out = out.replace(/آ/g, 'ا');
        }
        return out;
    }

    function computeMask(chars) {
        let mask = 0;
        for (let i = 0; i < chars.length; i++) {
            const bit = LETTER_BITS[chars[i]];
            if (bit !== undefined) {
                mask |= (1 << bit);
            }
        }
        return mask >>> 0;
    }

    function countChars(chars) {
        const counts = new Map();
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            counts.set(c, (counts.get(c) || 0) + 1);
        }
        return counts;
    }

    function canBuildWord(word, inputCounts, foldAlef) {
        const norm = foldAlef ? word.replace(/آ/g, 'ا') : normalizePersian(word, false);
        const chars = Array.from(norm);
        const needed = new Map();
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            const available = inputCounts.get(c);
            if (!available) return false;
            const next = (needed.get(c) || 0) + 1;
            if (next > available) return false;
            needed.set(c, next);
        }
        return true;
    }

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
            if (!Array.isArray(list)) return new Set();
            return new Set(
                list
                    .filter((w) => typeof w === 'string')
                    .map((w) => normalizePersian(w, false))
                    .filter(Boolean)
            );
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
            data
                .filter((w) => typeof w === 'string')
                .map((w) => normalizePersian(w, false))
                .filter(Boolean)
                .forEach((w) => saved.add(w));
            persistSaved();
            localStorage.setItem(SEED_FLAG, '1');
            Toast.fire({icon: 'success', title: (saved.size - before) + ' کلمه‌ی ذخیره‌شده‌ی قبلی منتقل شد'});
        } catch (e) { /* بدون فایل seed هم برنامه کار می‌کند */ }
    }

    /* ---------------- Dictionary (indexed by length + bitmask) ---------------- */
    async function ensureDictionary() {
        if (dictByLength) return dictByLength;
        const {data} = await axios.get(WORDS_URL, {timeout: 60000});
        const temp = new Map();

        for (let i = 0; i < data.length; i++) {
            const raw = typeof data[i] === 'string' ? data[i].trim() : '';
            if (!raw) continue;
            const norm = normalizePersian(raw, false);
            const chars = Array.from(norm);
            const len = chars.length;
            if (len === 0) continue;

            let bucket = temp.get(len);
            if (!bucket) {
                bucket = {words: [], maskList: []};
                temp.set(len, bucket);
            }
            bucket.words.push(raw);
            bucket.maskList.push(computeMask(chars));
        }

        dictByLength = new Map();
        temp.forEach((bucket, len) => {
            dictByLength.set(len, {
                words: bucket.words,
                masks: new Uint32Array(bucket.maskList)
            });
        });

        return dictByLength;
    }

    /* ---------------- Deterministic Solver + Unbiased Random Mode ---------------- */
    function findDictionaryMatches(letters, requestedLength, foldAlef) {
        const inputCounts = countChars(letters);
        const inputMask = computeMask(letters);
        const maxInputLen = letters.length;

        let targetLengths = [];
        if (requestedLength === 0) {
            const upper = Math.min(maxInputLen, MAX_DICT_LENGTH);
            for (let l = 2; l <= upper; l++) targetLengths.push(l);
        } else if (requestedLength <= maxInputLen) {
            targetLengths = [requestedLength];
        } else {
            return [];
        }

        const found = new Set();
        const targetLengthSet = new Set(targetLengths);

        for (let t = 0; t < targetLengths.length; t++) {
            const bucket = dictByLength.get(targetLengths[t]);
            if (!bucket) continue;

            const words = bucket.words;
            const masks = bucket.masks;
            for (let i = 0; i < words.length; i++) {
                const wm = masks[i];
                if (((wm & inputMask) >>> 0) !== wm) continue;
                const word = words[i];
                if (canBuildWord(word, inputCounts, foldAlef)) {
                    found.add(word);
                }
            }
        }

        // کلمات ذخیره‌شده‌ی کاربر حتی اگر در دیکشنری نباشند بررسی می‌شوند
        saved.forEach((word) => {
            if (found.has(word)) return;
            const len = Array.from(word).length;
            if (!targetLengthSet.has(len)) return;
            if (canBuildWord(word, inputCounts, foldAlef)) {
                found.add(word);
            }
        });

        return sortWords(found);
    }

    function generateRandomWord(letters, length) {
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

    function findRandomMatches(letters, requestedLength, count) {
        const length = requestedLength === 0 ? letters.length : Math.min(requestedLength, letters.length);
        const found = new Set();
        const maxAttempts = count * 20;

        for (let attempt = 0; attempt < maxAttempts && found.size < count; attempt++) {
            const word = generateRandomWord(letters, length);
            if (word) found.add(word);
        }

        return sortWords(found);
    }

    function sortWords(wordSet) {
        const all = Array.from(wordSet).sort((a, b) => collator.compare(a, b));
        return all.filter((w) => saved.has(w)).concat(all.filter((w) => !saved.has(w)));
    }

    /* ---------------- Render ---------------- */
    const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));

    function wordHtml(word, saveMode) {
        const isSaved = saved.has(word);
        const w = escapeHtml(word);
        const icon = saveMode
            ? `<i class="fa ${isSaved ? 'fa-trash-o del-string text-danger' : 'fa-floppy-o save-string text-info'}" data-str="${w}" title="${isSaved ? 'حذف از ذخیره‌ها' : 'ذخیره کلمه'}"></i>`
            : '';
        return `<div class="chars-div" data-word="${w}"><div class="chars ${isSaved ? 'bg-success' : ''}">${icon}<span class="chars-text">${w}</span></div></div>`;
    }

    function render(words, saveMode, elapsedMs) {
        const box = $('result');
        $('total-count').textContent = String(words.length);
        $('total-count').title = 'زمان پردازش: ' + elapsedMs + ' میلی‌ثانیه';
        $('saved-count').textContent = String(words.filter((w) => saved.has(w)).length);

        if (!words.length) {
            box.innerHTML = '<div class="empty"><div><i class="fa fa-search"></i><p>نتیجه‌ای یافت نشد.</p></div></div>';
            return;
        }
        box.innerHTML = '<div class="grid" id="grid">' + words.map((w) => wordHtml(w, saveMode)).join('') + '</div>';
        search();
    }

    function updateSavedCount() {
        $('saved-count').textContent = String(document.querySelectorAll('.chars.bg-success').length);
    }

    function toLength(value, fallback) {
        const raw = String(value ?? '').trim();
        if (raw === '') return fallback;
        const n = parseInt(raw, 10);
        if (!Number.isFinite(n) || n < 0) return fallback;
        return Math.min(n, 20);
    }

    async function run() {
        const foldAlef = $('fold-alef').checked;
        const normalizedInput = normalizePersian($('string').value, foldAlef);
        const letters = Array.from(normalizedInput);

        if (!letters.length) {
            dialog.fire({icon: 'warning', title: 'حروف وارد نشده', text: 'لطفاً حروف مورد نظر را وارد کنید.'});
            $('string').focus();
            return;
        }

        const length = toLength($('length').value, 5);
        const onlyWords = $('only-words').checked;
        const saveMode = $('save-string').checked;
        const btn = $('show-result');

        btn.disabled = true;
        $('total-count').textContent = '0';
        $('total-count').title = '';
        $('saved-count').textContent = '0';
        $('result').innerHTML = '<div class="empty"><div><div class="spinner"></div><p>در حال جستجوی کلمات...</p></div></div>';

        try {
            if (onlyWords) await ensureDictionary();
            await new Promise((r) => setTimeout(r, 10));
            const started = performance.now();
            const words = onlyWords
                ? findDictionaryMatches(letters, length, foldAlef)
                : findRandomMatches(letters, length, DEFAULT_COUNT);
            const elapsedMs = Math.round((performance.now() - started) * 10) / 10;
            render(words, saveMode, elapsedMs);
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
        const foldAlef = $('fold-alef').checked;
        const filter = normalizePersian($('search').value, foldAlef);
        document.querySelectorAll('.chars-div').forEach((el) => {
            const word = normalizePersian(el.dataset.word || el.textContent, foldAlef);
            el.hidden = filter !== '' && !matches(word, filter);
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
        const str = normalizePersian(icon.dataset.str, false);
        saved.add(str);
        persistSaved();
        swapIcon(icon, true);
        Toast.fire({icon: 'success', title: 'ذخیره شد: ' + str});
    }

    async function deleteWord(icon) {
        const str = normalizePersian(icon.dataset.str, false);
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

    function refreshGridSavedState() {
        document.querySelectorAll('#grid .chars-div').forEach((el) => {
            const word = normalizePersian(el.dataset.word || el.textContent, false);
            const icon = el.querySelector('i.save-string, i.del-string');
            const card = el.querySelector('.chars');
            const isSaved = saved.has(word);
            if (card) card.classList.toggle('bg-success', isSaved);
            if (icon) {
                icon.classList.toggle('fa-trash-o', isSaved);
                icon.classList.toggle('del-string', isSaved);
                icon.classList.toggle('text-danger', isSaved);
                icon.classList.toggle('fa-floppy-o', !isSaved);
                icon.classList.toggle('save-string', !isSaved);
                icon.classList.toggle('text-info', !isSaved);
                icon.title = isSaved ? 'حذف از ذخیره‌ها' : 'ذخیره کلمه';
            }
        });
        updateSavedCount();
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
            list
                .filter((w) => typeof w === 'string')
                .map((w) => normalizePersian(w, false))
                .filter(Boolean)
                .forEach((w) => saved.add(w));
            persistSaved();
            refreshGridSavedState();
            Toast.fire({icon: 'success', title: (saved.size - before) + ' کلمه‌ی جدید اضافه شد'});
        } catch (err) {
            dialog.fire({icon: 'error', title: 'فایل نامعتبر است', text: err.message});
        } finally {
            $('import-file').value = '';
        }
    }

    /* ---------------- Page scroll buttons ---------------- */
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
        $('fold-alef').addEventListener('change', search);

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
