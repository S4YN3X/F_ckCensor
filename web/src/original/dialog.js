// Extracted from S4YN3X/F_ckCensor assets/inject.js (MIT, see LICENSE).
    const DIALOG_CSS = [
        '.fkc-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;',
        'background:var(--ym-background-color-primary-enabled-overlay,rgba(0,0,0,.5));font-family:inherit}',
        '.fkc-dialog{width:min(620px,calc(100vw - 48px));max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box;',
        'background:var(--ym-background-color-primary-enabled-popover,#1a1a1a);border-radius:24px;padding:20px 24px 24px;',
        'box-shadow:0 1px 20px rgba(0,0,0,.48);display:flex;flex-direction:column;gap:22px;',
        'color:var(--ym-controls-color-secondary-text-enabled_variant,#fff)}',
        '.fkc-head{display:flex;align-items:center;justify-content:space-between;gap:12px}',
        '.fkc-h{margin:0;font-family:"YS Music","YS Text",sans-serif;font-size:24px;font-weight:800;letter-spacing:-.3px;',
        'color:var(--ym-controls-color-primary-text-enabled_variant,#e6e6e6);opacity:.8}',
        '.fkc-x{width:36px;height:36px;border:0;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;',
        'background:var(--ym-controls-color-secondary-default-enabled,rgba(255,255,255,.08));color:var(--ym-controls-color-secondary-on_default-enabled,#e6e6e6)}',
        '.fkc-x:hover{background:var(--ym-controls-color-secondary-default-hovered,rgba(255,255,255,.12))}',
        '.fkc-x svg{width:18px;height:18px}',
        '.fkc-top{display:flex;gap:20px;align-items:center}',
        '.fkc-cover{width:150px;height:150px;border-radius:14px;object-fit:cover;flex-shrink:0;background:rgba(255,255,255,.08)}',
        '.fkc-field{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px}',
        '.fkc-label{font-size:15px;font-weight:600;color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-input{height:46px;border:0;border-radius:12px;padding:0 14px;font:inherit;font-size:15px;outline:none;box-sizing:border-box;width:100%;',
        'background:var(--ym-surface-color-primary-enabled-list,rgba(255,255,255,.08));color:var(--ym-controls-color-secondary-text-enabled_variant,#fff)}',
        '.fkc-input:focus{box-shadow:0 0 0 2px var(--ym-controls-color-primary-default-focused_stroke,rgba(255,255,0,.5))}',
        '.fkc-artists{display:flex;flex-wrap:wrap;gap:8px;padding:8px;border-radius:12px;min-height:30px;',
        'background:var(--ym-surface-color-primary-enabled-list,rgba(255,255,255,.08))}',
        '.fkc-chip{display:flex;align-items:center;gap:8px;padding:4px 12px 4px 4px;border-radius:10px;font-size:14px;font-weight:500;',
        'background:var(--ym-controls-color-secondary-default-hovered,rgba(255,255,255,.12));color:var(--ym-controls-color-secondary-on_default-enabled,#e6e6e6)}',
        '.fkc-chip img,.fkc-chip i{width:26px;height:26px;border-radius:50%;object-fit:cover;background:rgba(255,255,255,.12)}',
        '.fkc-audio{display:flex;align-items:center;gap:20px}',
        '.fkc-status{flex:1;text-align:center;font-size:14px;color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-status b{color:var(--ym-controls-color-secondary-text-enabled_variant,#fff);font-weight:500}',
        '.fkc-btn{height:46px;border:0;border-radius:100px;padding:0 22px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}',
        '.fkc-primary{background:var(--ym-controls-color-primary-default-enabled,#ff0);color:var(--ym-controls-color-primary-on_default-enabled,#000)}',
        '.fkc-primary:hover{background:var(--ym-controls-color-primary-default-hovered,#dada0b)}',
        '.fkc-wide{width:280px}',
        '.fkc-narrow{width:min(420px,calc(100vw - 48px))}',
        '.fkc-area{height:auto;min-height:104px;padding:12px 14px;resize:vertical;line-height:1.4}',
        '.fkc-text{text-align:left;font-size:14px;line-height:1.45;color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.6))}',
        '.fkc-text b{color:var(--ym-controls-color-secondary-on_default-enabled,#fff);font-weight:600}',
        '.fkc-pair{display:flex;gap:10px;margin-top:4px}',
        '.fkc-pair .fkc-btn{flex:1}',
        '.fkc-secondary{background:var(--ym-controls-color-secondary-default-enabled,rgba(255,255,255,.08));color:var(--ym-controls-color-secondary-on_default-enabled,#e6e6e6)}',
        '.fkc-secondary:hover{background:var(--ym-controls-color-secondary-default-hovered,rgba(255,255,255,.12))}',
        '.fkc-btn:disabled{cursor:default;background:var(--ym-controls-color-primary-default-disabled,#333);color:var(--ym-controls-color-primary-on_default-disabled,#4d4d4d)}',
        '.fkc-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:6px}',
        '.fkc-foot-right{display:flex;gap:12px}',
        '.fkc-toast{position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:2147483001;padding:12px 18px;border-radius:14px;',
        'font-size:14px;background:var(--ym-background-color-primary-enabled-popover,#1a1a1a);color:var(--ym-controls-color-secondary-text-enabled_variant,#fff);',
        'box-shadow:0 1px 20px rgba(0,0,0,.48);max-width:480px;text-align:center}',
        '.fkc-coverbtn{position:relative;padding:0;border:0;background:none;cursor:pointer;border-radius:14px;flex-shrink:0}',
        '.fkc-coverhint{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;border-radius:14px;',
        'font-size:14px;font-weight:600;color:#fff;background:rgba(0,0,0,.5);opacity:0;transition:opacity .15s}',
        '.fkc-coverbtn:hover .fkc-coverhint{opacity:1}',
        '.fkc-small{font-size:13px}',
        '.fkc-artists{align-items:center;padding:10px 12px;gap:8px}',
        '.fkc-artists-sm{padding:8px}',
        '.fkc-chip-x{border:0;font:inherit;cursor:pointer;height:32px;box-sizing:border-box}',
        '.fkc-chip-x:hover:not(:disabled){text-decoration:line-through}',
        '.fkc-chip-x:disabled{cursor:default;opacity:.6}',
        '.fkc-round{width:32px;height:32px;border:0;border-radius:50%;cursor:pointer;flex-shrink:0;display:flex;align-items:center;',
        'justify-content:center;padding:0;background:var(--ym-controls-color-secondary-default-hovered,rgba(255,255,255,.12));',
        'color:var(--ym-controls-color-secondary-on_default-enabled,#e6e6e6)}',
        '.fkc-round:hover{background:var(--ym-controls-color-secondary-default-pressed,rgba(255,255,255,.2))}',
        '.fkc-round svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
        '.fkc-swrow{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:16px;font-weight:600;cursor:pointer;',
        'color:var(--ym-controls-color-secondary-text-enabled_variant,#fff);transition:color .15s}',
        '.fkc-swrow input{display:none}',
        '.fkc-swrow i{width:34px;height:20px;border-radius:10px;position:relative;flex-shrink:0;transition:background .15s;',
        'background:var(--ym-controls-color-secondary-default-hovered,rgba(255,255,255,.2))}',
        '.fkc-swrow i::after{content:"";position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;',
        'background:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.5));transition:transform .15s,background .15s}',
        '.fkc-swrow input:checked+i{background:var(--ym-controls-color-primary-default-enabled,#ff0)}',
        '.fkc-swrow input:checked+i::after{transform:translateX(14px);background:#000}',
        '.fkc-swrow.fkc-off{cursor:default;color:var(--ym-controls-color-primary-text-disabled,rgba(255,255,255,.3))}',
        '.fkc-swrow.fkc-off i{opacity:.5}',
        '.fkc-panel{border-radius:12px;padding:8px;background:var(--ym-surface-color-primary-enabled-list,rgba(255,255,255,.08))}',
        '.fkc-tracks{display:flex;flex-direction:column;max-height:320px;overflow:auto}',
        '.fkc-trow{display:flex;align-items:center;gap:12px;padding:8px;border-radius:10px}',
        '.fkc-trow:hover{background:var(--ym-controls-color-secondary-default-enabled,rgba(255,255,255,.05))}',
        '.fkc-tcover{width:40px;height:40px;border-radius:6px;object-fit:cover;flex-shrink:0;background:rgba(255,255,255,.12)}',
        '.fkc-idx{display:flex;flex-direction:column;flex-shrink:0}',
        '.fkc-idx button{width:22px;height:16px;padding:0;border:0;background:none;cursor:pointer;',
        'color:var(--ym-controls-color-primary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-idx button:hover:not(:disabled){color:var(--ym-controls-color-secondary-on_default-enabled,#fff)}',
        '.fkc-idx button:disabled{opacity:.3;cursor:default}',
        '.fkc-idx svg{width:100%;height:100%}',
        'svg.fkc-filled{fill:currentColor;stroke:none}',
        '.fkc-disk{display:flex;align-items:center;justify-content:space-between;padding:10px 8px 4px;font-size:15px;font-weight:700;',
        'color:var(--ym-controls-color-secondary-text-enabled_variant,#fff)}',
        '.fkc-disk .fkc-round{width:26px;height:26px}',
        '.fkc-addarea{padding:8px}',
        '.fkc-addrow{display:flex;gap:16px}',
        '.fkc-dashed{flex:1;height:44px;border-radius:8px;font:inherit;font-size:14px;font-weight:500;cursor:pointer;background:none;',
        'border:2px dashed var(--ym-controls-color-primary-text-enabled,rgba(255,255,255,.5));',
        'color:var(--ym-controls-color-primary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-dashed:hover{color:var(--ym-controls-color-secondary-text-enabled_variant,#fff);border-color:currentColor}',
        '.fkc-searchline{display:flex;align-items:center;gap:10px;margin-top:8px}',
        '.fkc-searchline .fkc-search{flex:1}',
        '.fkc-ownfile{display:flex;align-items:center;gap:8px;padding:0 16px}',
        '.fkc-ownfile svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round}',
        '.fkc-cform{display:flex;flex-direction:column;gap:14px;padding:12px;border-radius:10px;',
        'background:var(--ym-controls-color-secondary-default-enabled,rgba(255,255,255,.05))}',
        '.fkc-cfile{font-size:13px;color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-cbtns{justify-content:flex-end}',
        '.fkc-search{position:relative}',
        '.fkc-results[hidden],.fkc-search[hidden]{display:none}',
        '.fkc-results{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:2;display:flex;flex-direction:column;padding:6px;',
        'border-radius:12px;max-height:300px;overflow:auto;background:var(--ym-background-color-primary-enabled-popover,#1a1a1a);',
        'box-shadow:0 1px 20px rgba(0,0,0,.48)}',
        '.fkc-res{display:flex;align-items:center;gap:10px;padding:6px 8px;border:0;border-radius:8px;background:none;font:inherit;',
        'text-align:left;cursor:pointer;color:var(--ym-controls-color-secondary-text-enabled_variant,#fff)}',
        '.fkc-res:hover{background:var(--ym-controls-color-secondary-default-hovered,rgba(255,255,255,.12))}',
        '.fkc-res img,.fkc-res i{width:36px;height:36px;border-radius:6px;object-fit:cover;flex-shrink:0;background:rgba(255,255,255,.12)}',
        '.fkc-res-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
        '.fkc-res-txt b,.fkc-res-txt span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.fkc-res-txt b{font-size:15px;font-weight:500;color:var(--ym-controls-color-secondary-text-enabled_variant,#fff)}',
        '.fkc-res-txt span{font-size:13px;color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-res-empty{padding:12px;font-size:13px;text-align:center;color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.5))}',
        '.fkc-details summary{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:15px;font-weight:500;list-style:none;',
        'color:var(--ym-controls-color-secondary-text-enabled,rgba(255,255,255,.6))}',
        '.fkc-details summary::-webkit-details-marker{display:none}',
        '.fkc-details summary::before{content:"";width:0;height:0;border-left:7px solid currentColor;border-top:5px solid transparent;',
        'border-bottom:5px solid transparent;transition:transform .15s}',
        '.fkc-details[open] summary::before{transform:rotate(90deg)}',
        '.fkc-info{width:16px;height:16px;border-radius:50%;border:1.5px solid currentColor;display:inline-flex;align-items:center;',
        'justify-content:center;font-size:11px;font-weight:700;font-style:normal;cursor:help;box-sizing:border-box}',
        '.fkc-props{display:flex;flex-direction:column;gap:10px;margin-top:12px}',
        '.fkc-prop{display:flex;gap:10px;align-items:center}',
        '.fkc-prop .fkc-input:first-child{width:38%;flex-shrink:0}',
        '.fkc-prop .fkc-round{align-self:center}',
        '.fkc-dialog,.fkc-tracks,.fkc-results{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.2) transparent}',
    ].join('');

    function ensureDialogCss() {
        if (document.getElementById('fkc-dialog-css')) return;
        const st = document.createElement('style');
        st.id = 'fkc-dialog-css';
        st.textContent = DIALOG_CSS;
        document.head.appendChild(st);
    }

    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }
    function showToast(text) {
        ensureDialogCss();
        const t = el('div', 'fkc-toast', text);
        document.body.appendChild(t);
        setTimeout(() => t.remove(), 5000);
    }
    // Ссылка на версию без цензуры от пользователя: только http(s), до 500 символов, не на программу
    // или архив. Неподходящая — пусто (сообщение уйдёт без неё)
    const BAD_SOURCE_EXT = ['.exe', '.msi', '.bat', '.cmd', '.scr', '.apk', '.dmg', '.pkg', '.zip', '.rar', '.7z', '.js', '.vbs', '.ps1'];
    function sourceUrl(raw) {
        const v = String(raw || '').trim();
        if (!v || v.length > 500) return '';
        let u;
        try { u = new URL(v); } catch (_) { return ''; }
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
        if (v.split('').some((c) => c.charCodeAt(0) <= 32)) return '';
        const path = u.pathname.toLowerCase();
        if (BAD_SOURCE_EXT.some((e) => path.endsWith(e))) return '';
        return u.href;
    }

    // Окно перед отправкой: где цензура и, если знают, ссылка на версию без цензуры — с ней
    // модераторам не надо искать оригинал. Возвращает { comment, source } или null — передумали
    function askReportComment(kind) {
        return new Promise((resolve) => {
            const overlay = el('div', 'fkc-overlay');
            const dlg = el('div', 'fkc-dialog fkc-narrow');
            overlay.appendChild(dlg);
            const head = el('div', 'fkc-head');
            head.appendChild(el('h2', 'fkc-h', kind === 'track-wrong' ? 'В замене цензура' : 'Сообщить о цензуре'));
            dlg.appendChild(head);
            dlg.appendChild(el('div', 'fkc-text', kind === 'track-wrong'
                ? 'Трек уже заменён, но в замене тоже есть цензура? Напишите, в каком моменте, — модераторы проверят и поставят оригинал.'
                : 'Напишите, в каком моменте цензура: запикано слово, вырезан кусок, заменён текст. Тайминги сильно помогают найти оригинал без цензуры.'));
            const area = el('textarea', 'fkc-input fkc-area');
            area.maxLength = 500;
            area.placeholder = kind === 'album' ? 'Например: «Название трека» — 0:45 запикано слово' : 'Например: 0:45 запикано слово, 1:30 вырезан куплет';
            dlg.appendChild(area);
            // ссылка на версию без цензуры — необязательна
            const srcField = el('div', 'fkc-field');
            srcField.appendChild(el('div', 'fkc-label', 'Ссылка на версию без цензуры — если знаете, трек появится быстрее'));
            const src = el('input', 'fkc-input');
            src.type = 'url';
            src.maxLength = 500;
            src.spellcheck = false;
            src.placeholder = 'Например, ссылка на YouTube или VK';
            srcField.appendChild(src);
            const srcErr = el('div', 'fkc-text');
            srcErr.hidden = true;
            srcField.appendChild(srcErr);
            dlg.appendChild(srcField);
            const pair = el('div', 'fkc-pair');
            const cancel = el('button', 'fkc-btn fkc-secondary', 'Отмена');
            const send = el('button', 'fkc-btn fkc-primary', 'Отправить');
            pair.appendChild(cancel);
            pair.appendChild(send);
            dlg.appendChild(pair);
            const done = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
            const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
            document.addEventListener('keydown', onKey, true);
            overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) done(null); });
            cancel.addEventListener('click', () => done(null));
            send.addEventListener('click', () => {
                const raw = src.value.trim();
                const source = sourceUrl(raw);
                if (raw && !source) {
                    srcErr.textContent = 'Нужна ссылка на страницу с треком (http:// или https://), не на файл программы или архив.';
                    srcErr.hidden = false;
                    src.focus();
                    return;
                }
                done({ comment: area.value.trim(), source });
            });
            document.body.appendChild(overlay);
            setTimeout(() => area.focus(), 0);
        });
    }
