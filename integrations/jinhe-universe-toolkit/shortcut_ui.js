import { official } from './official.js';
import { createStaminaLock } from './stamina_lock.js';
import { installApiProxy } from './api_proxy.js';

const STYLES = ['immersive', 'phone', 'drawer_domains', 'overlays'];
const SHELL = 'jinhe-phone-shell';
const FRAME = 'jinhe-phone-frame';
const OWN = 'jinhe-toolkit-standalone';
const CONSOLE = 'app_var_console';

export function mountButtons(doc, open, stamina, proxy) {
    const actions = doc.querySelector('#jinhe-companion-panel .jh-comp-actions');
    const menu = doc.getElementById('extensionsMenu');
    function add(parent, key, label, action, icon, title) {
        const id = 'jinhe-toolkit-' + key;
        if (!parent) return;
        let item = doc.getElementById(id);
        if (!item) {
            item = doc.createElement(parent === menu ? 'div' : 'button');
            item.id = id;
            if (parent === menu) {
                item.className = 'list-group-item flex-container flexGap5 interactable';
                item.tabIndex = 0;
                const glyph = doc.createElement('i');
                glyph.className = 'fa-solid ' + icon;
                item.appendChild(glyph);
                item.appendChild(doc.createElement('span'));
                item.addEventListener('keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (!event.repeat) action(event);
                });
            } else {
                item.type = 'button';
                item.className = 'jh-btn jh-btn-xs';
            }
            item.addEventListener('click', action);
            parent.appendChild(item);
        }
        const text = parent === menu ? item.querySelector('span') : item;
        if (text.textContent !== label) text.textContent = label;
        if (title && item.title !== title) item.title = title;
    }
    const toggle = () => {
        stamina.toggle();
        mountButtons(doc, open, stamina, proxy);
    };
    const status = stamina.enabled ? '开' : '关';
    add(actions, 'phone', '📱 随身机', () => open('home'));
    add(actions, 'console', '🎛️ 调卡变量', () => open(CONSOLE));
    add(actions, 'stamina', '♾️ 腰力:' + status, toggle);
    add(menu, 'menu-phone', '金河随身机（直达）', () => open('home'), 'fa-mobile-screen');
    add(menu, 'menu-console', '金河调卡变量（修改器）', () => open(CONSOLE), 'fa-sliders');
    add(menu, 'menu-stamina', '金河无限腰力：' + status, toggle, 'fa-infinity');
    const switchApi = event => event?.shiftKey ? proxy.choose() : proxy.toggle();
    const label = '🔌 状态栏API:' + (proxy.enabled ? '开' : '关');
    const title = proxy.title;
    add(actions, 'api', label, switchApi, null, title);
    add(menu, 'menu-api', label, switchApi, 'fa-plug', title);
}

export function installShortcuts(host, load = official, stamina = createStaminaLock(host), proxy = installApiProxy(host)) {
    const doc = host.document;
    const active = () => doc.body.classList.contains('jh-immersive-active');
    const native = () => doc.getElementById(SHELL);
    const toast = (message, kind = 'info') => (host.toastr?.[kind] || host.toastr?.info)?.(message);
    let shell, opening = false, epoch = 0, key, api;

    function close() {
        epoch++;
        if (shell?.isOpen()) {
            shell.hide();
            if (native() && !native().hidden) doc.body.classList.add('jh-phone-open');
        }
    }

    function drawer(tab) {
        close();
        if (typeof api?.openDrawer === 'function') api.openDrawer(tab === 'wind' ? 'tingfeng' : tab);
        else {
            const entry = doc.getElementById('jinhe-os-menu-item') || doc.getElementById('jinhe-universe-os-menu-btn');
            if (typeof entry?.click === 'function') entry.click();
            else toast('请从金河宇宙打开大中枢。');
        }
    }

    async function open(appId = 'home') {
        if (opening) return;
        opening = true;
        const ticket = ++epoch;
        const parked = [];
        try {
            api = host.JinheUniverse;
            const scope = api?.phone?.countyScope?.();
            if (!scope?.key || !(scope.stage >= 2)) {
                toast(appId === CONSOLE ? '请先打开金河县统一经济版单人存档，再调卡变量。' : '请先打开启用九号随身机的金河县存档。');
                return;
            }
            if (active() || native() && !native().hidden) {
                close();
                toast('请使用沉浸舞台里的随身机。');
                return;
            }
            const valid = () => ticket === epoch && !active() && host.JinheUniverse === api &&
                api.phone.countyScope()?.stamp === scope.stamp;
            const [styles, phone] = await Promise.all([load('core/style_loader'), load('ui/phone_shell')]);
            if (!valid()) return;
            await styles.ensureStyleSheets(STYLES);
            if (!valid()) return;
            key = scope.key;
            shell ||= phone.createPhoneShell({
                api, onToast: toast, onOpenSidePane: drawer, onOpenHub: drawer,
                // 官方在 show 内固定了两个 ID。onLayerOpen 在同一调用栈、浏览器绘制前执行。
                onLayerOpen() {
                    if (doc.getElementById(OWN)) return;
                    const overlay = [...doc.querySelectorAll('#' + SHELL)].at(-1);
                    if (!overlay || overlay.hidden || doc.getElementById('jinhe-phone-choice-modal')) return;
                    overlay.id = OWN;
                    const frame = overlay.querySelector('#' + FRAME);
                    if (frame) frame.id = OWN + '-frame';
                },
            });
            // 舞台 hide 后原节点仍在。只在首次创建时临时让出隐藏节点的 ID，保留节点和监听器。
            if (!doc.getElementById(OWN) && native()) {
                if (!native().hidden) return;
                const hidden = native();
                for (const node of [hidden, hidden.querySelector('#' + FRAME)]) {
                    if (!node) continue;
                    parked.push([node, node.id]);
                    node.id = 'jinhe-toolkit-parked-' + node.id;
                }
            }
            const result = await shell.show({ appId, forceJinheOs: true });
            if (!valid() || result?.opened !== 'jinhe_os' || !doc.getElementById(OWN) || native() && !native().hidden) close();
        } catch {
            close();
            shell?.destroy?.();
            shell = null;
            toast('随身机加载失败，请检查 jinhe-universe 目录、版本和手机模块。', 'warning');
        } finally {
            for (const [node, id] of parked) node.id = id;
            if (native() && !native().hidden) doc.body.classList.add('jh-phone-open');
            opening = false;
        }
    }

    async function refresh() {
        if (opening || !shell?.isOpen()) return;
        try {
            if (active() || api.phone.countyScope()?.key !== key) return close();
            await shell.refresh();
        } catch {
            close();
            toast('随身机刷新失败，请重新打开。', 'warning');
        }
    }

    const mount = () => {
        if (host.JinheUniverse?.phone) mountButtons(doc, open, stamina, proxy);
    };
    proxy.subscribe(mount);
    const observer = new host.MutationObserver(records => {
        if (!host.JinheUniverse?.phone) return;
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                const targets = '#extensionsMenu, #jinhe-companion-panel, .jh-comp-actions';
                if (node.matches(targets) || node.querySelector(targets)) return mount();
            }
        }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    // 单独观察 body，避免监听整个酒馆的 class 变化。
    const mode = new host.MutationObserver(() => {
        if (active() && (opening || shell?.isOpen())) close();
    });
    mode.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
    doc.addEventListener('keydown', event => {
        if (event.key === 'Escape' && (opening || shell?.isOpen())) {
            event.preventDefault();
            event.stopPropagation();
            close();
        }
    }, true);
    mount();
    return { mount, open, close, refresh };
}
