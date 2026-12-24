import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBrowserEnvironment, MiniNode } from './helpers/mini-dom.mts';

class TestElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly childNodes: TestElement[] = [];
  readonly attrs = new Map<string, string>();

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [name, value] of Object.entries(attrs)) {
      this.attrs.set(name.toLowerCase(), value);
    }
  }

  get attributes(): Array<{ name: string; value: string }> {
    return Array.from(this.attrs, ([name, value]) => ({ name, value }));
  }

  get firstChild(): TestElement | null {
    return this.childNodes[0] ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name.toLowerCase());
  }

  insertBefore(node: TestElement, ref: TestElement): void {
    const index = this.childNodes.indexOf(ref);
    if (index === -1) this.childNodes.push(node);
    else this.childNodes.splice(index, 0, node);
  }

  removeChild(node: TestElement): void {
    const index = this.childNodes.indexOf(node);
    if (index !== -1) this.childNodes.splice(index, 1);
  }
}

class TestDocumentFragment {
  readonly childNodes: TestElement[] = [];

  insertBefore(node: TestElement, ref: TestElement): void {
    const index = this.childNodes.indexOf(ref);
    if (index === -1) this.childNodes.push(node);
    else this.childNodes.splice(index, 0, node);
  }

  removeChild(node: TestElement): void {
    const index = this.childNodes.indexOf(node);
    if (index !== -1) this.childNodes.splice(index, 1);
  }
}

class TestTemplateElement {
  readonly content = new TestDocumentFragment();

  set innerHTML(html: string) {
    const tag = html.match(/^<a\s+([^>]*)>/i);
    if (!tag) return;

    const attrs: Record<string, string> = {};
    for (const match of tag[1]!.matchAll(/([^\s=]+)="([^"]*)"/g)) {
      attrs[match[1]!.toLowerCase()] = match[2]!;
    }
    this.content.childNodes.push(new TestElement('a', attrs));
  }
}

function withMinimalDom(fn: () => void): void {
  const globals = globalThis as unknown as {
    document?: { createElement(tagName: string): TestTemplateElement };
    Node?: { ELEMENT_NODE: number };
  };
  const originalDocument = globals.document;
  const originalNode = globals.Node;

  globals.Node = { ELEMENT_NODE: 1 };
  globals.document = {
    createElement(tagName: string) {
      assert.equal(tagName, 'template');
      return new TestTemplateElement();
    },
  };

  try {
    fn();
  } finally {
    if (originalDocument === undefined) delete globals.document;
    else globals.document = originalDocument;
    if (originalNode === undefined) delete globals.Node;
    else globals.Node = originalNode;
  }
}

function withBrowserDom(fn: () => void): void {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalNode = Object.getOwnPropertyDescriptor(globalThis, 'Node');
  const browser = createBrowserEnvironment();

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: browser.document,
  });
  Object.defineProperty(globalThis, 'Node', {
    configurable: true,
    value: MiniNode,
  });

  try {
    fn();
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as { document?: unknown }).document;
    if (originalNode) Object.defineProperty(globalThis, 'Node', originalNode);
    else delete (globalThis as { Node?: unknown }).Node;
  }
}

describe('dom-utils construction helpers', () => {
  it('withBrowserDom exposes standard node-type contracts', () => {
    withBrowserDom(() => {
      const element = document.createElement('div');
      const text = document.createTextNode('content');
      const fragment = document.createDocumentFragment();

      assert.equal(Node.ELEMENT_NODE, 1);
      assert.equal(Node.TEXT_NODE, 3);
      assert.equal(Node.DOCUMENT_FRAGMENT_NODE, 11);
      assert.equal(element.nodeType, Node.ELEMENT_NODE);
      assert.equal(text.nodeType, Node.TEXT_NODE);
      assert.equal(fragment.nodeType, Node.DOCUMENT_FRAGMENT_NODE);
    });
  });
});
