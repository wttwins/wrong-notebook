/**
 * RetryErrorDialog 组件测试
 * 「AI 修正重试」点击后弹出的错误信息编辑框：预填失败命令、可补充、确认后回传全文
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '@/lib/translations';
import { RetryErrorDialog } from '@/components/geogebra/retry-error-dialog';

describe('RetryErrorDialog', () => {
    let root: Root;
    let container: HTMLDivElement;
    const g = translations.zh.geogebra;

    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.restoreAllMocks();
    });

    const render = (props: Partial<Parameters<typeof RetryErrorDialog>[0]> = {}) => {
        const merged = {
            open: true,
            initialErrors: 'SetAnimationSpeed(t, 1)\nFx(x) = x^2',
            strings: g,
            onSubmit: vi.fn(),
            onCancel: vi.fn(),
            ...props,
        };
        act(() => {
            root.render(<RetryErrorDialog {...merged} />);
        });
        return merged;
    };

    function findTextarea(): HTMLTextAreaElement {
        // Radix Dialog 经 Portal 渲染到 document.body，不在 root 容器内
        const textarea = document.body.querySelector('textarea');
        if (!textarea) throw new Error('textarea not rendered');
        return textarea;
    }

    function findButtonByText(text: string): HTMLButtonElement {
        const button = Array.from(document.body.querySelectorAll('button')).find(
            (b) => b.textContent?.includes(text)
        );
        if (!button) throw new Error(`button "${text}" not rendered`);
        return button;
    }

    it('打开时预填错误信息', () => {
        render();
        expect(findTextarea().value).toBe('SetAnimationSpeed(t, 1)\nFx(x) = x^2');
    });

    it('编辑后点确认，以编辑后的全文回调 onSubmit', () => {
        const props = render();
        act(() => {
            const event = new Event('input', { bubbles: true });
            const setter = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value'
            )?.set;
            setter?.call(findTextarea(), '未定义的变量P\nSetAnimationSpeed(t, 1)');
            findTextarea().dispatchEvent(event);
        });
        act(() => {
            findButtonByText('开始修正').click();
        });
        expect(props.onSubmit).toHaveBeenCalledWith('未定义的变量P\nSetAnimationSpeed(t, 1)');
        expect(props.onCancel).not.toHaveBeenCalled();
    });

    it('点取消回调 onCancel 且不回调 onSubmit', () => {
        const props = render();
        act(() => {
            findButtonByText('取消').click();
        });
        expect(props.onCancel).toHaveBeenCalled();
        expect(props.onSubmit).not.toHaveBeenCalled();
    });

    it('open=false 时不渲染内容', () => {
        render({ open: false });
        expect(document.body.querySelector('textarea')).toBeNull();
    });
});
