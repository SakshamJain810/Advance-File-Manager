import { describe, it, expect, beforeEach } from 'vitest';
import { useExplorerStore } from '../src/renderer/store/explorerStore';

beforeEach(() => {
  // Reset the singleton store between tests.
  useExplorerStore.setState({
    tabs: [],
    activeTabId: null,
    clipboardOperation: null,
    clipboardPaths: [],
    closedTabs: []
  });
});

describe('explorer tab lifecycle', () => {
  it('closing a tab records it for reopening and returns to the previous tab', () => {
    const a = useExplorerStore.getState().openTab('C:\\A');
    const b = useExplorerStore.getState().openTab('C:\\B');
    expect(useExplorerStore.getState().activeTabId).toBe(b);

    useExplorerStore.getState().closeTab(b);
    const s = useExplorerStore.getState();
    expect(s.activeTabId).toBe(a);
    expect(s.closedTabs.map((t) => t.dir)).toEqual(['C:\\B']);
  });

  it('reopenClosedTab opens the most recently closed tab folder', () => {
    useExplorerStore.getState().openTab('C:\\A');
    const b = useExplorerStore.getState().openTab('C:\\B');
    useExplorerStore.getState().closeTab(b);

    const id = useExplorerStore.getState().reopenClosedTab();
    expect(id).not.toBeNull();
    const reopened = useExplorerStore.getState().tabs.find((t) => t.id === id);
    expect(reopened?.currentDir).toBe('C:\\B');
    // The stack is consumed.
    expect(useExplorerStore.getState().closedTabs.length).toBe(0);
  });

  it('reopenClosedTab is a no-op when nothing was closed', () => {
    useExplorerStore.getState().openTab('C:\\A');
    expect(useExplorerStore.getState().reopenClosedTab()).toBeNull();
  });

  it('closing the active tab activates the last remaining tab', () => {
    useExplorerStore.getState().openTab('C:\\A');
    const b = useExplorerStore.getState().openTab('C:\\B');
    useExplorerStore.getState().closeTab(b);
    expect(useExplorerStore.getState().activeTabId).not.toBeNull();
    expect(useExplorerStore.getState().tabs.length).toBe(1);
  });
});
