// Issues 3 and 4: where the `==` markers actually land.
import { describe, it, expect } from "vitest";
import ReadingHighlighterPlugin from "../src/main";
import { SelectionLogic } from "../src/core/SelectionLogic";
import { TFile } from "./obsidian-stub.js";
import { createObsidianWindow, renderHtml } from "./dom-helpers.js";

export async function setup(raw, html) {
    const window = createObsidianWindow();
    const doc = window.document;
    const content = doc.getElementById("content");
    renderHtml(content, html);

    const file = new TFile("note.md");
    let current = raw;
    const view = {
        file,
        contentEl: content,
        containerEl: content,
        getMode: () => "preview",
        getViewType: () => "markdown",
    };
    const app = {
        vault: {
            read: async () => current,
            modify: async (_f, c) => {
                current = c;
            },
            getAbstractFileByPath: () => null,
        },
        metadataCache: { getFileCache: () => ({ embeds: [] }) },
        fileManager: { processFrontMatter: async () => {} },
        workspace: { getActiveViewOfType: () => view, on: () => {}, off: () => {} },
    };
    const plugin = new ReadingHighlighterPlugin(app, { id: "t", version: "0" });
    await plugin.loadSettings();
    plugin.settings.enableSmartParagraphSelection = false;
    plugin.settings.enableHaptics = false;
    plugin.settings.learnedNormRules = [];
    plugin.logic = new SelectionLogic(app, () => []);
    return { window, doc, content, plugin, view, out: () => current };
}

/** Text nodes of the rendered container, in document order. */
export function textNodes(root) {
    const out = [];
    const walk = (n) => {
        if (n.nodeType === 3) out.push(n);
        else for (const c of n.childNodes) walk(c);
    };
    walk(root);
    return out;
}

export async function highlightRange(ctx, startNode, startOff, endNode, endOff) {
    const range = ctx.doc.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, endOff);
    const sel = ctx.window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    await ctx.plugin.highlightSelection(ctx.view, { text: range.toString(), range });
}

describe("reading view generated content", () => {
    it("highlights the correct text beside a missing image without editing its error message", async () => {
        const raw = "![[missing.png]]\nrate and rate";
        const html =
            '<p><span class="internal-embed file-embed mod-empty-attachment">Missing rate</span><br>rate and rate</p>';
        const ctx = await setup(raw, html);
        const node = textNodes(ctx.content).at(-1);
        await highlightRange(ctx, node, 9, node, 13);
        expect(ctx.out()).toBe("![[missing.png]]\nrate and ==rate==");

        const error = textNodes(ctx.content)[0];
        await highlightRange(ctx, error, 0, error, 7);
        expect(ctx.out()).toBe("![[missing.png]]\nrate and ==rate==");
    });

    it("highlights callout body text independently of its title and preserves links", async () => {
        const raw = "> [!info] Title\n> Source: [[target|reference]]. rate\n> More rate";
        const html =
            '<div class="callout"><div class="callout-title-inner">Title</div><div class="callout-content"><p>Source: <a>reference</a>. rate<br>More rate</p></div></div>';
        const ctx = await setup(raw, html);
        const node = textNodes(ctx.content).at(-1);
        await highlightRange(ctx, node, 5, node, 9);
        expect(ctx.out()).toBe("> [!info] Title\n> Source: [[target|reference]]. rate\n> More ==rate==");
    });

    it("toggles a colour inside a callout with separate body and source paragraphs", async () => {
        const raw =
            "> [!note] 강의 스크립트 보충\n> 교수님은 **하이브리드 모형**이라고 불렀다.\n>\n> **출처** `week9.txt`";
        const html =
            '<div class="callout"><div class="callout-title-inner">강의 스크립트 보충</div><div class="callout-content"><p>교수님은 <strong>하이브리드 모형</strong>이라고 불렀다.</p><p><strong>출처</strong> <code>week9.txt</code></p></div></div>';
        const ctx = await setup(
            raw,
            `<div class="markdown-source-view" hidden>${html}</div><div class="markdown-reading-view">${html}</div>`
        );
        const readingView = ctx.content.querySelector(".markdown-reading-view");
        ctx.view.previewMode = { containerEl: readingView };
        const target = readingView.querySelector("strong");
        const range = ctx.doc.createRange();
        range.selectNodeContents(target);
        const snapshot = { text: range.toString(), range };

        await ctx.plugin.applyColorByIndex(ctx.view, 2, snapshot, true);
        const highlighted =
            "> [!note] 강의 스크립트 보충\n> 교수님은 **==🟡하이브리드 모형==**이라고 불렀다.\n>\n> **출처** `week9.txt`";
        expect(ctx.out()).toBe(highlighted);

        await ctx.plugin.applyColorByIndex(ctx.view, 2, snapshot, true);
        expect(ctx.out()).toBe(raw);
    });
});

describe("issue 3: list marker must stay outside the highlight", () => {
    const raw = [
        "# Título",
        "",
        "Párrafo introductorio del artículo.",
        "",
        "- La novela *Primera* (2023), del autor regional.",
        "- Segundo elemento de la lista.",
        "",
        "Párrafo final.",
    ].join("\n");
    const html = [
        "<h1>Título</h1>",
        "<p>Párrafo introductorio del artículo.</p>",
        "<ul><li>La novela <em>Primera</em> (2023), del autor regional.</li>",
        "<li>Segundo elemento de la lista.</li></ul>",
        "<p>Párrafo final.</p>",
    ].join("");

    it("selecting one bullet keeps the marker outside", async () => {
        const ctx = await setup(raw, html);
        const li = ctx.content.querySelectorAll("li")[0];
        const nodes = textNodes(li);
        await highlightRange(ctx, nodes[0], 0, nodes[nodes.length - 1], nodes[nodes.length - 1].nodeValue.length);
        expect(ctx.out()).toContain("- ==La novela *Primera* (2023), del autor regional.==");
        expect(ctx.out()).not.toContain("==- ");
    });

    it("selecting the whole article keeps every marker outside", async () => {
        const ctx = await setup(raw, html);
        const nodes = textNodes(ctx.content);
        const last = nodes[nodes.length - 1];
        await highlightRange(ctx, nodes[0], 0, last, last.nodeValue.length);
        expect(ctx.out()).not.toContain("==- ");
        expect(ctx.out()).not.toContain("==# ");
    });
});

describe("issue 4: extending an existing highlight", () => {
    const raw =
        "==Nació en el norte, en el occidente del país.[^4] Era un miembro del primer grupo, como su esposa.== Su segundo nombre procedió de un comerciante lejano.";
    const html =
        "<p><mark>Nació en el norte, en el occidente del país.<sup class='footnote-ref'>1</sup> Era un miembro del primer grupo, como su esposa.</mark> Su segundo nombre procedió de un comerciante lejano.</p>";

    it("merges into one highlight ending after the final period", async () => {
        const ctx = await setup(raw, html);
        const nodes = textNodes(ctx.content);
        // Start inside the existing highlight, at "Era un miembro…"
        const inner = nodes.find((n) => n.nodeValue.includes("Era un miembro"));
        const startOff = inner.nodeValue.indexOf("Era un miembro");
        const last = nodes[nodes.length - 1];
        await highlightRange(ctx, inner, startOff, last, last.nodeValue.length);

        const out = ctx.out();
        // Exactly one highlight, spanning the whole paragraph, period included.
        expect((out.match(/==/g) || []).length).toBe(2);
        expect(out.startsWith("==Nació")).toBe(true);
        expect(out.trimEnd().endsWith("lejano.==")).toBe(true);
    });
});
