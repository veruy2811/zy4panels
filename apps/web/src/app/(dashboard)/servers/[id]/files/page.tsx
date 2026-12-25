'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { apiFetch } from '@/lib/api';

type FileEntry = {
  name: string;
  path: string;
  is_directory: boolean;
  is_symlink: boolean;
  size_bytes: number;
  mode: string;
  modified_at: string;
};

export default function ServerFilesPage() {
  const params = useParams<{ id: string }>();
  const serverId = params.id;
  const [currentPath, setCurrentPath] = useState('.');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [content, setContent] = useState('');
  const [folderName, setFolderName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (nextPath: string) => {
    setBusy(true);
    try {
      const result = await apiFetch<{ entries: FileEntry[] }>(`/servers/${serverId}/files/list`, {
        method: 'POST',
        body: JSON.stringify({ path: nextPath }),
      });
      setEntries(result.entries);
      setCurrentPath(nextPath);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load directory');
    } finally {
      setBusy(false);
    }
  }, [serverId]);

  useEffect(() => { load('.'); }, [load]);

  async function openEntry(entry: FileEntry) {
    if (entry.is_symlink) {
      setError('Symbolic links are not opened in the web file manager.');
      return;
    }
    if (entry.is_directory) {
      setSelectedPath('');
      setContent('');
      await load(entry.path);
      return;
    }
    setBusy(true);
    try {
      const result = await apiFetch<{ content: string }>(`/servers/${serverId}/files/read`, {
        method: 'POST',
        body: JSON.stringify({ path: entry.path }),
      });
      setSelectedPath(entry.path);
      setContent(result.content);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open file');
    } finally {
      setBusy(false);
    }
  }

  async function saveFile() {
    if (!selectedPath) return;
    setBusy(true);
    try {
      await apiFetch(`/servers/${serverId}/files/write`, {
        method: 'POST',
        body: JSON.stringify({ path: selectedPath, content }),
      });
      setError('');
      await load(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save file');
    } finally {
      setBusy(false);
    }
  }

  async function createFolder() {
    if (!folderName.trim()) return;
    const folderPath = currentPath === '.' ? folderName.trim() : `${currentPath}/${folderName.trim()}`;
    setBusy(true);
    try {
      await apiFetch(`/servers/${serverId}/files/mkdir`, {
        method: 'POST',
        body: JSON.stringify({ path: folderPath }),
      });
      setFolderName('');
      await load(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder');
    } finally {
      setBusy(false);
    }
  }

  async function searchFiles() {
    if (!searchQuery.trim()) { setSearchResults([]); return; }
    setBusy(true);
    try {
      const result = await apiFetch<{ results: FileEntry[] }>(`/servers/${serverId}/files/search`, {
        method: 'POST',
        body: JSON.stringify({ query: searchQuery.trim() }),
      });
      setSearchResults(result.results);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setBusy(false);
    }
  }

  async function renameEntry(entry: FileEntry) {
    const nextName = window.prompt('New name', entry.name);
    if (!nextName || nextName === entry.name) return;
    const parent = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1) : '';
    setBusy(true);
    try {
      await apiFetch(`/servers/${serverId}/files/rename`, {
        method: 'POST',
        body: JSON.stringify({ from: entry.path, to: parent + nextName }),
      });
      await load(currentPath);
      setSearchResults([]);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rename failed');
    } finally {
      setBusy(false);
    }
  }

  async function copyEntry(entry: FileEntry) {
    const nextName = window.prompt('Copy name', `${entry.name}.copy`);
    if (!nextName) return;
    const parent = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1) : '';
    setBusy(true);
    try {
      await apiFetch(`/servers/${serverId}/files/copy`, {
        method: 'POST',
        body: JSON.stringify({ from: entry.path, to: parent + nextName }),
      });
      await load(currentPath);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copy failed');
    } finally {
      setBusy(false);
    }
  }

  async function changePermissions(entry: FileEntry) {
    const mode = window.prompt('Octal permissions (e.g. 0644 or 0755)', entry.mode || '0644');
    if (!mode) return;
    setBusy(true);
    try {
      await apiFetch(`/servers/${serverId}/files/chmod`, {
        method: 'POST',
        body: JSON.stringify({ path: entry.path, mode }),
      });
      await load(currentPath);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Permission update failed');
    } finally {
      setBusy(false);
    }
  }

  async function createArchive() {
    if (!entries.length) return;
    const archiveName = `archive-${Date.now()}.tar.gz`;
    const archivePath = currentPath === '.' ? archiveName : `${currentPath}/${archiveName}`;
    setBusy(true);
    try {
      const result = await apiFetch<{ archive: string; size_bytes: number }>(`/servers/${serverId}/files/archive`, {
        method: 'POST',
        body: JSON.stringify({ archive_path: archivePath, sources: entries.map((entry) => currentPath === '.' ? entry.name : `${currentPath}/${entry.name}`) }),
      });
      await load(currentPath);
      setError(`Archive created: ${result.archive}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Archive creation failed');
    } finally {
      setBusy(false);
    }
  }

  async function deleteEntry(entry: FileEntry) {
    if (!window.confirm(`Delete "${entry.name}"?`)) return;
    setBusy(true);
    try {
      await apiFetch(`/servers/${serverId}/files/delete`, {
        method: 'POST',
        body: JSON.stringify({ path: entry.path }),
      });
      if (selectedPath === entry.path) {
        setSelectedPath('');
        setContent('');
      }
      await load(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete entry');
    } finally {
      setBusy(false);
    }
  }

  async function uploadFile(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : '';
      const target = currentPath === '.' ? file.name : `${currentPath}/${file.name}`;
      setBusy(true);
      try {
        await apiFetch(`/servers/${serverId}/files/upload`, {
          method: 'POST',
          body: JSON.stringify({ path: target, content_base64: base64 }),
        });
        await load(currentPath);
        setError('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not upload file');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(file);
  }

  async function downloadEntry(entry: FileEntry) {
    setBusy(true);
    try {
      const result = await apiFetch<{ content_base64: string }>(`/servers/${serverId}/files/download`, {
        method: 'POST',
        body: JSON.stringify({ path: entry.path }),
      });
      const binary = atob(result.content_base64);
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes]));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = entry.name;
      anchor.click();
      URL.revokeObjectURL(url);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download file');
    } finally {
      setBusy(false);
    }
  }

  function goUp() {
    if (currentPath === '.') return;
    const parts = currentPath.split('/');
    parts.pop();
    load(parts.length ? parts.join('/') : '.');
  }

  return (
    <AppShell title="Server File Manager" subtitle={`Server ${serverId} • sandboxed volume browser and text editor`}>
      {error && <div className="nexus-panel mb-4 border-nexus-rose/40 p-3 text-sm text-nexus-rose">{error}</div>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <section className="nexus-panel min-w-0 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button onClick={goUp} disabled={currentPath === '.' || busy} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-40">Up</button>
            <code className="min-w-0 flex-1 truncate text-xs text-nexus-cyan">/{currentPath === '.' ? '' : currentPath}</code>
            <button onClick={() => load(currentPath)} disabled={busy} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200">Refresh</button>
          </div>
          <div className="mb-3 flex gap-2">
            <input value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder="New folder name" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-obsidian-800 px-3 py-2 text-sm text-white" />
            <button onClick={createFolder} disabled={busy || !folderName.trim()} className="nexus-btn-primary">Create</button>
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:border-nexus-cyan">
              Upload file
              <input type="file" className="hidden" onChange={(e) => uploadFile(e.target.files?.[0])} />
            </label>
            <button onClick={createArchive} disabled={busy || entries.length === 0} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-40">Archive folder</button>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); searchFiles(); }} className="mb-3 flex gap-2">
            <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search files and folders" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-obsidian-800 px-3 py-2 text-xs text-white" />
            <button disabled={busy || !searchQuery.trim()} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:opacity-40">Search</button>
            {searchResults.length > 0 && <button type="button" onClick={() => setSearchResults([])} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-400">Clear</button>}
          </form>
          {searchResults.length > 0 && <div className="mb-3 rounded-lg border border-nexus-cyan/30 p-2"><p className="mb-1 text-[11px] text-nexus-cyan">Search results ({searchResults.length})</p>{searchResults.map((entry) => <button key={entry.path} onClick={() => openEntry(entry)} className="block w-full truncate py-1 text-left text-xs text-slate-300 hover:text-nexus-cyan">{entry.path}</button>)}</div>}
          <div className="overflow-hidden rounded-xl border border-slate-800">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 bg-obsidian-800 px-3 py-2 text-[11px] uppercase tracking-wider text-slate-500">
              <span>Name</span><span>Size</span><span>Actions</span>
            </div>
            {entries.map((entry) => (
              <div key={entry.path} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-t border-slate-800 px-3 py-2 text-xs">
                <button onClick={() => openEntry(entry)} className="min-w-0 truncate text-left text-slate-200 hover:text-nexus-cyan">
                  {entry.is_directory ? '▸ ' : '▤ '}{entry.name}{entry.is_symlink ? ' (symlink)' : ''}
                </button>
                <span className="text-slate-500">{entry.is_directory ? '—' : formatBytes(entry.size_bytes)}</span>
                <div className="flex gap-1">
                  {!entry.is_directory && <button onClick={() => downloadEntry(entry)} className="rounded border border-slate-700 px-2 py-1 text-slate-300" title="Download">↓</button>}
                  <button onClick={() => renameEntry(entry)} disabled={busy} className="rounded border border-slate-700 px-2 py-1 text-slate-300" title="Rename">✎</button>
                  <button onClick={() => copyEntry(entry)} disabled={busy} className="rounded border border-slate-700 px-2 py-1 text-slate-300" title="Copy">⧉</button>
                  <button onClick={() => changePermissions(entry)} disabled={busy} className="rounded border border-slate-700 px-2 py-1 text-slate-300" title="Permissions">⚙</button>
                  <button onClick={() => deleteEntry(entry)} disabled={busy} className="rounded border border-slate-700 px-2 py-1 text-nexus-rose" title="Delete">×</button>
                </div>
              </div>
            ))}
            {!busy && entries.length === 0 && <p className="p-4 text-xs text-slate-500">This directory is empty.</p>}
            {busy && <p className="p-4 text-xs text-slate-500">Working…</p>}
          </div>
        </section>
        <section className="nexus-panel min-w-0 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Text Editor</h2>
              <p className="truncate text-xs text-slate-500">{selectedPath || 'Select a text file from the directory'}</p>
            </div>
            <button onClick={saveFile} disabled={busy || !selectedPath} className="nexus-btn-primary">Save</button>
          </div>
          <textarea value={content} onChange={(e) => setContent(e.target.value)} disabled={!selectedPath} spellCheck={false} className="min-h-[28rem] w-full resize-y rounded-xl border border-slate-800 bg-[#080c13] p-4 font-mono text-xs leading-6 text-slate-200 outline-none focus:border-nexus-cyan disabled:opacity-50" placeholder="Open a text file to edit it…" />
          <p className="mt-2 text-[11px] text-slate-500">Text editor limit: 2 MB. Binary files should be downloaded instead.</p>
        </section>
      </div>
    </AppShell>
  );
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
