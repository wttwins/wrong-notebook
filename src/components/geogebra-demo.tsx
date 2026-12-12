"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, Fullscreen } from "lucide-react";

interface GeogebraDemoProps {
    commands: string;
    height?: number;
    showToolBar?: boolean;
    showAlgebraInput?: boolean;
    showMenuBar?: boolean;
    className?: string;
    /** 命令执行完成后回调失败的命令列表（undefined 变量/未知指令等），供 AI 修正重试 */
    onCommandErrors?: (failedCommands: string[]) => void;
}

// ── Singleton script loader ─────────────────────────────────────────────
let ggbScriptPromise: Promise<void> | null = null;

function loadGeoGebraScript(): Promise<void> {
    if (ggbScriptPromise) return ggbScriptPromise;
    ggbScriptPromise = new Promise<void>((resolve, reject) => {
        if (typeof window !== "undefined" && (window as any).GGBApplet) {
            resolve();
            return;
        }
        const s = document.createElement("script");
        s.src = "https://www.geogebra.org/apps/deployggb.js";
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => {
            ggbScriptPromise = null;
            reject(new Error("Failed to load GeoGebra"));
        };
        document.head.appendChild(s);
    });
    return ggbScriptPromise;
}

// ── Command helpers ─────────────────────────────────────────────────────
/**
 * 按顶层分号拆分一行内的多条命令（尊重引号与括号嵌套，不误伤
 * Text("...;...") 与嵌套结构）。AI 常把多条命令用 ; 连在一行——整段一次
 * evalCommand 会被 GeoGebra 同时解析，导致"未定义变量"（定义尚未生效）。
 */
function splitTopLevelSemicolons(line: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let cur = "";
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
            cur += ch;
            if (ch === "\\") { cur += line[++i] ?? ""; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
        if (ch === "(" || ch === "[" || ch === "{") depth++;
        else if (ch === ")" || ch === "]" || ch === "}") depth--;
        if (ch === ";" && depth === 0) {
            if (cur.trim()) parts.push(cur.trim());
            cur = "";
            continue;
        }
        cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
}

function parseCommands(raw: string): string[] {
    if (!raw?.trim()) return [];
    const t = raw.trim();
    if (t.startsWith("[")) {
        try {
            const a = JSON.parse(t);
            if (Array.isArray(a))
                return a
                    .filter((c): c is string => typeof c === "string" && c.trim() !== "")
                    .flatMap((c) => splitTopLevelSemicolons(c))
                    .filter((c) => c && !c.startsWith("//"));
        } catch { /* fall through */ }
    }
    return t.split("\n")
        .flatMap((c) => splitTopLevelSemicolons(c.trim()))
        .filter((c) => c && !c.startsWith("//"));
}

const API_PREFIXES = [
    "setcoordsystem", "setaxesvisible", "setgridvisible", "setcolor",
    "setlinethickness", "setlinestyle", "setpointsize", "setpointstyle",
    "setlabelvisible", "setcaption", "setvisible", "setfilling",
    "setvalue", "setfixed", "setbackgroundcolor",
    // AI 常把 JS API 方法名当脚本指令发（这些名字不是 GeoGebra 脚本指令），
    // 路由到画布 API 直接调用，等效实现模型意图
    "setanimationspeed", "setanimating", "startanimation", "stopanimation",
];

// GeoGebra 官方脚本指令（小写），用于区分"函数定义名"与"指令调用"
const GGB_KNOWN_COMMANDS = new Set([
    "if", "slider", "segment", "circle", "line", "point", "polygon",
    "intersect", "midpoint", "perpendicularline", "parallelline", "angle",
    "text", "locus", "reflect", "translate", "rotate", "ellipse", "distance",
    "function", "derivative", "integral", "root", "extremum", "vector",
    "sum", "max", "min", "setvalue", "setcolor", "setanimating",
    "startanimation", "setanimationspeed", "setlinestyle", "setlinewidth",
    "setpointsize", "setpointstyle", "setcaption", "setfilling", "setfixed",
    "settrace", "setlabelmode", "setconditionalcolor", "zoomin", "zoomout",
    "pan", "centerof", "setactview", "setgridvisible", "showaxes", "showgrid",
    ...API_PREFIXES,
]);

// 绘图命令但参数中包含字符串字面量（引号），无法走 evalCommand 的自由文本通道
// （该通道出于安全会拒绝含引号的命令），因此用专用解析器处理。
// 注意：这里只放行「构造函数」，不放行 Execute/SetValue 等可写入的 API。
const LITERAL_COMMANDS = ["text"];

function isApiCall(cmd: string): boolean {
    const l = cmd.toLowerCase().trim();
    return API_PREFIXES.some((p) => l.startsWith(p + "("));
}

function isLiteralCommand(cmd: string): boolean {
    const l = cmd.toLowerCase().trim();
    return LITERAL_COMMANDS.some((p) => l.startsWith(p + "("));
}

/**
 * 去除字符串字面量后的剩余部分中是否含有危险字符。
 * 用于拒绝 Text("x", (0,0)) <inject> 这类拼接注入。
 */
function hasUnsafeOutsideStrings(s: string): boolean {
    let out = "";
    let quote: string | null = null;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (quote) {
            if (ch === "\\") { i++; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        out += ch;
    }
    return /[<>]/.test(out);
}

/**
 * 按顶层逗号切分参数，尊重括号与引号嵌套。
 * 例：Text("AB = 5", (0.2, 2.3)) → ['"AB = 5"', '(0.2, 2.3)']
 */
function splitArgs(s: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let cur = "";
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (quote) {
            cur += ch;
            if (ch === "\\") { cur += s[++i] ?? ""; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
        if (ch === "(" || ch === "[" || ch === "{") depth++;
        else if (ch === ")" || ch === "]" || ch === "}") depth--;
        if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; continue; }
        cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
}

/**
 * 宽松解析单个参数：引号 → 字符串；纯数字 → 数字；括号元组 → 数组；
 * 其余（对象名、布尔）原样作为字符串，由 GeoGebra 自行解释。
 */
function parseArgValue(raw: string): unknown {
    const t = raw.trim();
    if (t.length >= 2 &&
        ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
        return t.slice(1, -1).replace(/\\(["'\\])/g, "$1");
    }
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (t === "true" || t === "false") return t === "true";
    if (t.startsWith("(") && t.endsWith(")")) {
        return splitArgs(t.slice(1, -1)).map(parseArgValue);
    }
    return t;
}

function parseLiteralCommand(cmd: string): { m: string; a: unknown[] } | null {
    const m = cmd.trim().match(/^(\w+)\(([\s\S]*)\)$/);
    if (!m) return null;
    if (hasUnsafeOutsideStrings(m[2])) return null;
    return { m: m[1], a: splitArgs(m[2]).map(parseArgValue) };
}

function parseApiArgs(cmd: string): { m: string; a: unknown[] } | null {
    const m = cmd.match(/^(\w+)\(([\s\S]+)\)$/);
    if (!m) return null;
    try {
        // Safe parsing: only allow numbers, booleans, strings, and arrays
        const argsStr = m[2].trim();
        // Simple JSON-like array: [1, 2, 3] or ["a", "b"]
        if (argsStr.startsWith('[') && argsStr.endsWith(']')) {
            return { m: m[1], a: JSON.parse(argsStr) };
        }
        // Single value: number, boolean, or quoted string
        if (/^-?\d+(\.\d+)?$/.test(argsStr)) {
            return { m: m[1], a: [Number(argsStr)] };
        }
        if (argsStr === 'true' || argsStr === 'false') {
            return { m: m[1], a: [argsStr === 'true'] };
        }
        if ((argsStr.startsWith('"') && argsStr.endsWith('"')) ||
            (argsStr.startsWith("'") && argsStr.endsWith("'"))) {
            return { m: m[1], a: [argsStr.slice(1, -1)] };
        }
        // Multiple comma-separated values
        const parts = argsStr.split(',').map(s => s.trim());
        const parsed: unknown[] = parts.map(p => {
            if (/^-?\d+(\.\d+)?$/.test(p)) return Number(p);
            if (p === 'true' || p === 'false') return p === 'true';
            if ((p.startsWith('"') && p.endsWith('"')) ||
                (p.startsWith("'") && p.endsWith("'"))) return p.slice(1, -1);
            return p; // Keep as string for object names etc.
        });
        return { m: m[1], a: parsed };
    }
    catch { return null; }
}

/**
 * GeoGebra 的函数定义名必须是单个字母（多字母名如 fx(s)= 会被当作指令解析，
 * 报"未知的指令"）。扫描整批命令中形如 Name(...) = 的多字母函数定义，
 * 统一重命名为未被占用的单个小写字母（定义与全部引用一致改名）。
 */
function normalizeFunctionNames(cmds: string[]): string[] {
    const isLiteral = cmds.map(isLiteralCommand);
    const codeCmds = cmds.filter((_, i) => !isLiteral[i]);

    // 已定义的对象名（行首赋值/定义，如 s = Slider(...)、P = (1,2)）
    const definedNames = new Set<string>();
    for (const c of codeCmds) {
        const m = c.match(/^\s*([A-Za-z][A-Za-z0-9]*)\s*=/);
        if (m) definedNames.add(m[1]);
    }

    // 收集已占用的单个小写字母（函数/变量名命名空间与命令名不冲突）
    const usedLower = new Set<string>();
    for (const c of codeCmds) {
        for (const m of c.matchAll(/\b([a-z])\b/g)) usedLower.add(m[1]);
    }

    // 找出多字母函数定义名（排除已知指令；单字母名合法，不动）
    const defNames = new Set<string>();
    for (const c of codeCmds) {
        const m = c.match(/^([A-Za-z][A-Za-z0-9]*)\s*\([^)]*\)\s*=/);
        if (m && m[1].length > 1 && !GGB_KNOWN_COMMANDS.has(m[1].toLowerCase())) {
            defNames.add(m[1]);
        }
    }
    if (defNames.size === 0) return cmds;

    // 按偏好顺序分配未占用的单字母名
    const pool = ['f', 'g', 'h', 'u', 'v', 'w', 'k', 'm', 'n'];
    const assigned = new Map<string, string>();
    for (const name of defNames) {
        const letter = pool.find((l) => !usedLower.has(l) && ![...assigned.values()].includes(l))
            ?? pool.find((l) => ![...assigned.values()].includes(l))
            ?? name.charAt(0).toLowerCase();
        assigned.set(name, letter);
        usedLower.add(letter);
    }

    let out = cmds.map((c, i) => {
        if (isLiteral[i]) return c;
        let s = c;
        for (const [name, letter] of assigned) {
            s = s.replace(new RegExp(`\\b${name}\\b`, 'g'), letter);
        }
        return s;
    });

    // 函数自变量与已有对象重名时（如已有滑动条 s，又写 f(s) = ...），
    // GeoGebra 不把它当函数定义，转而求值报"未定义的变量"。
    // 在该定义行内把自变量一致改为未占用的字母（推荐 x），行内所有引用同步改名。
    const paramPool = ['x', 'u', 'v', 'w', 'k'];
    out = out.map((c) => {
        const m = c.match(/^([a-z])\(([A-Za-z])\)\s*=/);
        if (!m) return c;
        const func = m[1];
        const param = m[2];
        const conflict = (definedNames.has(param) && param !== func)
            || (assigned.has(param) && assigned.get(param) !== param);
        if (!conflict) return c;
        const newParam = paramPool.find((l) => l !== func
            && !definedNames.has(l) && !usedLower.has(l))
            ?? 'x';
        usedLower.add(newParam);
        return c.replace(new RegExp(`\\b${param}\\b`, 'g'), newParam);
    });

    return out;
}

function runCommands(api: any, cmds: string[]): string[] {
    // Text() 等含字符串字面量的命令需要唯一标签，避免多个文本对象互相覆盖
    let labelSeq = 0;
    // 收集执行失败的命令（未定义的变量、未知的指令等），回传给 AI 修正
    const failed: string[] = [];

    // GeoGebra 函数定义名必须是单个字母（多字母名如 fx(s)= 会被当作指令解析，
    // 报"未知的指令"）。先把整批命令中的多字母函数定义统一重命名为未占用的
    // 单个小写字母，再逐条执行。
    const normalized = normalizeFunctionNames(cmds);

    for (let cmd of normalized) {
        try {
            if (isApiCall(cmd)) {
                const p = parseApiArgs(cmd);
                if (p) {
                    // 方法名大小写自适应：AI 常发 PascalCase 的 JS API 名（如 SetAnimationSpeed），
                    // 而画布 API 是小驼峰（setAnimationSpeed），按原样 → 首字母小写逐级回退查找
                    const candidates = [p.m, p.m.charAt(0).toLowerCase() + p.m.slice(1)];
                    const fn = candidates.map((n) => api[n]).find((f) => typeof f === 'function');
                    if (fn) fn(...p.a);
                    else failed.push(cmd);
                } else {
                    failed.push(cmd);
                }
            } else if (isLiteralCommand(cmd)) {
                // Text("说明", (x, y)) 这类命令含有引号，会被下面的安全过滤拒绝，
                // 因此改走这里：校验后分配唯一标签，再交给 evalCommand 执行。
                const p = parseLiteralCommand(cmd);
                if (!p) {
                    console.warn(`[GGB] Blocked unsafe command: ${cmd.substring(0, 60)}`);
                    failed.push(cmd);
                    continue;
                }
                const label = `ggbText${labelSeq++}`;
                const ok = api.evalCommand(`${label} = ${cmd.trim()}`);
                if (!ok) failed.push(cmd);
            } else {
                // Basic command validation: only allow safe characters
                const sanitized = cmd.trim();
                if (sanitized && !/[<>'"]/.test(sanitized)) {
                    const ok = api.evalCommand(sanitized);
                    if (!ok) failed.push(cmd);
                } else {
                    console.warn(`[GGB] Blocked potentially unsafe command: ${cmd.substring(0, 50)}`);
                    failed.push(cmd);
                }
            }
        } catch (e) {
            console.warn(`[GGB] Failed: ${cmd}`, e);
            failed.push(cmd);
        }
    }
    return failed;
}

// ── Component ───────────────────────────────────────────────────────────
export function GeogebraDemo({
    commands,
    height = 700,
    showToolBar = false,
    showAlgebraInput = false,
    showMenuBar = false,
    className = "",
    onCommandErrors,
}: GeogebraDemoProps) {
    // This ref points to a div that React NEVER puts children into.
    // All GeoGebra DOM is injected via innerHTML in the effect, so
    // React's reconciler never touches the inside of this node.
    const ggbHostRef = useRef<HTMLDivElement>(null);
    const apiRef = useRef<any>(null);
    const idRef = useRef(`ggb-${Math.random().toString(36).slice(2, 9)}`);
    // 最新回调 ref：effect 依赖不含回调，避免回调身份变化触发 applet 重建
    const onCommandErrorsRef = useRef(onCommandErrors);
    onCommandErrorsRef.current = onCommandErrors;

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isFullscreen, setIsFullscreen] = useState(false);

    const containerRef = useRef<HTMLDivElement>(null);

    // ── 全屏切换（浏览器 Fullscreen API）────────────────────────────────
    const handleFullscreen = useCallback(() => {
        const el = containerRef.current;
        if (!el) return;
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => { /* 忽略 */ });
        } else {
            el.requestFullscreen().catch(() => { /* iOS 等不支持时静默忽略 */ });
        }
    }, []);

    // 全屏状态变化时只更新状态；实际尺寸调整由下方 effect 在布局回流后执行
    useEffect(() => {
        const onChange = () => {
            setIsFullscreen(document.fullscreenElement === containerRef.current);
        };
        document.addEventListener("fullscreenchange", onChange);
        return () => document.removeEventListener("fullscreenchange", onChange);
    }, []);

    // 全屏进入/退出（或 height 变化）后调整画布尺寸。
    // 等一帧让浏览器完成布局回流再测量宽度，否则退出全屏瞬间会量到过渡尺寸导致画布变小。
    useEffect(() => {
        const raf = requestAnimationFrame(() => {
            const ggbDiv = ggbHostRef.current?.firstElementChild as HTMLElement | null;
            if (!ggbDiv) return;
            const w = isFullscreen
                ? window.innerWidth
                : (ggbHostRef.current?.offsetWidth || ggbDiv.offsetWidth || 800);
            const h = isFullscreen ? window.innerHeight : height;
            ggbDiv.style.width = "100%";
            ggbDiv.style.height = `${h}px`;
            const api = apiRef.current;
            if (api?.setSize) api.setSize(w, h);
        });
        return () => cancelAnimationFrame(raf);
    }, [isFullscreen, height]);

    const cmds = useMemo(() => parseCommands(commands), [commands]);

    // ── Init effect: load script → inject applet → run commands ─────────
    useEffect(() => {
        if (typeof window === "undefined" || cmds.length === 0) return;

        let dead = false;
        const id = idRef.current;

        loadGeoGebraScript().then(() => {
            if (dead) return;
            const GGBApplet = (window as any).GGBApplet;
            if (!GGBApplet) { setError("GeoGebra 未正确加载"); setLoading(false); return; }

            const el = ggbHostRef.current;
            if (!el) return;

            // Write the inject target directly — React never reconciles this.
            el.innerHTML = `<div id="${id}" style="width:100%;height:${height}px"></div>`;

            try {
                const applet = new GGBApplet({
                    appName: "classic",
                    width: "100%",
                    height,
                    showToolBar,
                    showAlgebraInput,
                    showMenuBar,
                    showResetIcon: false,
                    enableRightClick: true,
                    enableShiftDragZoom: true,
                    language: "zh",
                    appletOnLoad: (api: any) => {
                        if (dead) return;
                        apiRef.current = api;
                        const ggbDiv = ggbHostRef.current?.firstElementChild as HTMLElement | null;
                        if (ggbDiv) {
                            ggbDiv.style.width = '100%';
                            const w = ggbHostRef.current?.offsetWidth || ggbDiv.offsetWidth || 800;
                            api.setSize(w, height);
                        }
                        const failedCommands = runCommands(api, cmds);
                        setLoading(false);
                        // 有执行失败的命令时回传给调用方（供 AI 修正重试）
                        if (failedCommands.length > 0) onCommandErrorsRef.current?.(failedCommands);
                    },
                }, true);
                // deployggb.js auto-resolves the codebase — do NOT call setHTML5Codebase
                applet.inject(id);
            } catch (e) {
                console.error("[GGB] Init failed:", e);
                if (!dead) { setError("GeoGebra 初始化失败"); setLoading(false); }
            }
        }).catch((e) => {
            console.error("[GGB] Script load failed:", e);
            if (!dead) { setError("无法加载 GeoGebra 组件"); setLoading(false); }
        });

        return () => {
            dead = true;
            // Cleanup GeoGebra instance to prevent memory leaks
            try {
                const api = apiRef.current;
                if (api && typeof api.remove === 'function') {
                    api.remove();
                }
            } catch (e) {
                console.warn('[GGB] Cleanup failed:', e);
            }
            apiRef.current = null;
            // Clear injected DOM
            if (ggbHostRef.current) {
                ggbHostRef.current.innerHTML = '';
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cmds, showToolBar, showAlgebraInput, showMenuBar]);

    if (cmds.length === 0) return null;

    return (
        <div ref={containerRef} className={`relative rounded-lg border bg-card ${className}`}>
            {/* Header */}
            <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30">
                <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                        GeoGebra 动态演示
                    </span>
                    {loading && <Loader2 className="h-3 w-3 md:h-5 md:w-5 animate-spin text-muted-foreground" />}
                </div>
                <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0"
                        onClick={handleFullscreen}
                        title={isFullscreen ? "退出全屏" : "全屏"}>
                        <Fullscreen className="h-3.5 w-3.5 md:h-6 md:w-6" />
                    </Button>
                </div>
            </div>

            {/*
             * GeoGebra container — NO React children inside.
             * The effect writes innerHTML directly, so React never
             * tries to reconcile DOM nodes inside this div.
             */}
            <div ref={ggbHostRef} style={{ width: '100%' }} />

            {/* Loading overlay — sibling, not child of ggbHost */}
            {loading && (
                <div
                    className="absolute inset-0 z-10 flex items-center justify-center bg-background/80 rounded-b-lg"
                    style={{ top: 37 }}
                >
                    <div className="flex flex-col items-center gap-2">
                        <Loader2 className="h-6 w-6 animate-spin text-primary" />
                        <span className="text-sm text-muted-foreground">加载 GeoGebra...</span>
                    </div>
                </div>
            )}

            {/* Error */}
            {error && (
                <div
                    className="flex items-center justify-center text-sm text-destructive"
                    style={{ minHeight: height }}
                >
                    {error}
                </div>
            )}
        </div>
    );
}
