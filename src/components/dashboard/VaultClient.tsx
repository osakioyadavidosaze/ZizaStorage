"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  AudioLines,
  Check,
  ChevronRight,
  Cloud,
  File,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  LockKeyhole,
  LogOut,
  Menu,
  Minus,
  Moon,
  MoreHorizontal,
  Music2,
  Search,
  Shield,
  ShieldCheck,
  Share2,
  Square,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { FileUploader } from "@/components/files/FileUploader";
import { UpgradeProModal } from "@/components/UpgradeProModal";
import { formatBytes, safeStorageFileName } from "@/lib/files";
import { createClient } from "@/utils/supabase/client";

declare global {
  interface Window {
    zizaWindow?: {
      minimize: () => void;
      toggleMaximize: () => void;
      close: () => void;
    };
  }
}

const STORAGE_BUCKET = "vault";
const FREE_QUOTA = 100 * 1024 ** 2;
const PRO_QUOTA = 10 * 1024 ** 3;
const FILE_COLUMNS =
  "id,user_id,folder_id,storage_path,name,content_type,size_bytes,created_at,is_starred,deleted_at";
const PIN_STORAGE_KEY = "ziza-vault-lock";

type VaultFile = {
  id: string;
  user_id: string;
  folder_id: string | null;
  storage_path: string;
  name: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
  is_starred: boolean;
  deleted_at: string | null;
};

type VaultFolder = {
  id: string;
  name: string;
  parent_id: string | null;
  created_at: string;
};

type Section = "all" | "photos" | "documents" | "audio" | "shared" | "starred" | "trash" | `folder:${string}`;

function categoryOf(file: VaultFile) {
  const type = (file.content_type || "").toLowerCase();
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/") || ["mp4", "webm", "mov"].includes(extension)) return "video";
  if (type.startsWith("audio/") || ["mp3", "m4a", "wav", "ogg", "aac"].includes(extension)) return "audio";
  if (type === "application/pdf" || ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "md"].includes(extension)) return "document";
  return "other";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (Array.isArray(value) && value.length) return toRecord(value[0]);
  return null;
}

function usageFromRpc(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && Number.isFinite(Number(value))) return Number(value);
  const row = toRecord(value);
  const amount = row?.used_bytes ?? row?.storage_used_bytes ?? row?.total_bytes ?? row?.vault_usage;
  return typeof amount === "number" || (typeof amount === "string" && Number.isFinite(Number(amount)))
    ? Number(amount)
    : null;
}

async function hashPin(pin: string, salt: string) {
  const bytes = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getElectronWindowState() {
  return typeof window !== "undefined" && Boolean(window.zizaWindow);
}

function subscribeToElectronWindow() {
  return () => {};
}

function createStoragePath(userId: string, fileName: string) {
  return `${userId}/${Date.now()}_${crypto.randomUUID()}_${safeStorageFileName(fileName)}`;
}

export function VaultClient() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [section, setSection] = useState<Section>("all");
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [quotaWarning, setQuotaWarning] = useState("");
  const [usedBytes, setUsedBytes] = useState(0);
  const [quotaBytes, setQuotaBytes] = useState(FREE_QUOTA);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [activeFile, setActiveFile] = useState<VaultFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [pinRecord, setPinRecord] = useState("");
  const [isLocked, setIsLocked] = useState(false);
  const [pinEntry, setPinEntry] = useState("");
  const [pinError, setPinError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const isElectronWindow = useSyncExternalStore(
    subscribeToElectronWindow,
    getElectronWindowState,
    () => false,
  );

  const refreshVault = useCallback(async (userId: string, metadataQuota?: unknown) => {
    setMessage("");
    const supabase = createClient();
    const [
      { data: fileRows, error: filesError },
      { data: folderRows, error: foldersError },
      { data: usageData, error: usageError },
      { data: profileData, error: profileError },
    ] = await Promise.all([
      supabase.from("files").select(FILE_COLUMNS).order("created_at", { ascending: false }),
      supabase.from("folders").select("id,name,parent_id,created_at").order("name"),
      supabase.rpc("get_vault_usage"),
      supabase.from("profiles").select("storage_limit_bytes").eq("id", userId).maybeSingle(),
    ]);

    if (filesError) throw new Error(`Could not load vault files: ${filesError.message}`);
    if (foldersError) throw new Error(`Could not load folders: ${foldersError.message}`);

    const loadedFiles = (fileRows ?? []) as VaultFile[];
    setFiles(loadedFiles);
    setFolders((folderRows ?? []) as VaultFolder[]);
    const fallbackUsage = loadedFiles.reduce((sum, file) => sum + Number(file.size_bytes || 0), 0);
    const rpcUsage = usageError ? null : usageFromRpc(usageData);
    setUsedBytes(rpcUsage ?? fallbackUsage);
    setQuotaWarning(
      usageError || rpcUsage === null
        ? `Live storage usage is unavailable${usageError ? `: ${usageError.message}` : "."} Showing the total from your file list.`
        : "",
    );

    if (!profileError && profileData?.storage_limit_bytes) {
      setQuotaBytes(Number(profileData.storage_limit_bytes));
    } else {
      const metadataLimit = Number(metadataQuota);
      setQuotaBytes(Number.isFinite(metadataLimit) && metadataLimit > 0 ? metadataLimit : FREE_QUOTA);
      if (profileError) {
        setQuotaWarning((current) =>
          [current, `Could not read your storage plan: ${profileError.message}`].filter(Boolean).join(" "),
        );
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    async function initialize() {
      try {
        const [authResult, lockValue] = await Promise.all([
          supabase.auth.getUser(),
          Promise.resolve(window.localStorage.getItem(PIN_STORAGE_KEY) ?? ""),
        ]);
        if (!active) return;
        if (authResult.error) throw authResult.error;
        if (!authResult.data.user) {
          router.replace("/login/");
          return;
        }

        const savedTheme = window.localStorage.getItem("ziza-vault-theme");
        if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
        setPinRecord(lockValue);
        setIsLocked(Boolean(lockValue));
        setUser(authResult.data.user);
        await refreshVault(
          authResult.data.user.id,
          authResult.data.user.user_metadata?.storage_limit_bytes,
        );
      } catch (error) {
        if (active) setMessage(errorText(error));
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void initialize();
    return () => {
      active = false;
    };
  }, [refreshVault, router]);

  useEffect(() => {
    window.localStorage.setItem("ziza-vault-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!menuOpen) return;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setMenuOpen(false); }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const liveFiles = files.filter((file) => !file.deleted_at);
  const trashFiles = files.filter((file) => Boolean(file.deleted_at));
  const currentFolder = section.startsWith("folder:")
    ? folders.find((folder) => folder.id === section.slice(7))
    : undefined;
  const visibleFiles = useMemo(() => {
    const query = search.trim().toLowerCase();
    return files.filter((file) => {
      const kind = categoryOf(file);
      const matches =
        section === "all" ? !file.deleted_at :
        section === "photos" ? !file.deleted_at && (kind === "image" || kind === "video") :
        section === "documents" ? !file.deleted_at && kind === "document" :
        section === "audio" ? !file.deleted_at && kind === "audio" :
        section === "shared" ? false :
        section === "starred" ? !file.deleted_at && file.is_starred :
        section === "trash" ? Boolean(file.deleted_at) :
        !file.deleted_at && file.folder_id === section.slice(7);
      return matches && (!query || file.name.toLowerCase().includes(query));
    });
  }, [files, search, section]);
  const remainingBytes = Math.max(0, quotaBytes - usedBytes);
  const isPro = quotaBytes >= PRO_QUOTA;
  const title =
    section === "all" ? "All files" :
    section === "photos" ? "Photos & videos" :
    section === "documents" ? "Documents" :
    section === "audio" ? "Audio & voice notes" :
    section === "shared" ? "Shared from chat" :
    section === "starred" ? "Starred" :
    section === "trash" ? "Trash" :
    currentFolder?.name ?? "Folder";

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name || !user) return;
    try {
      const { data, error } = await createClient()
        .from("folders")
        .insert({ user_id: user.id, parent_id: null, name })
        .select("id,name,parent_id,created_at")
        .single();
      if (error) throw error;
      setFolders((current) => [...current, data as VaultFolder].sort((a, b) => a.name.localeCompare(b.name)));
      setFolderName("");
      setIsCreatingFolder(false);
      setSection(`folder:${data.id}`);
    } catch (error) {
      setNotice(`Could not create folder: ${errorText(error)}`);
    }
  }

  async function openFile(file: VaultFile) {
    setActiveFile(file);
    setPreviewUrl("");
    setIsPreviewLoading(true);
    try {
      const { data, error } = await createClient()
        .storage.from(STORAGE_BUCKET)
        .createSignedUrl(file.storage_path, 60 * 60);
      if (error) throw error;
      setPreviewUrl(data.signedUrl);
    } catch (error) {
      setNotice(`Could not open this file: ${errorText(error)}`);
    } finally {
      setIsPreviewLoading(false);
    }
  }

  async function downloadFile(file: VaultFile) {
    try {
      const { data, error } = await createClient()
        .storage.from(STORAGE_BUCKET)
        .createSignedUrl(file.storage_path, 60, { download: file.name });
      if (error) throw error;
      const link = document.createElement("a");
      link.href = data.signedUrl;
      link.download = file.name;
      link.rel = "noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      setNotice(`Could not download file: ${errorText(error)}`);
    }
  }

  async function shareFile(file: VaultFile, sendToChat = false) {
    try {
      const { data, error } = await createClient()
        .storage.from(STORAGE_BUCKET)
        .createSignedUrl(file.storage_path, 60 * 60);
      if (error) throw error;
      if (sendToChat && navigator.share) {
        await navigator.share({ title: file.name, text: "Shared from Ziza Vault", url: data.signedUrl });
        setNotice("Share sheet opened.");
      } else {
        await navigator.clipboard.writeText(data.signedUrl);
        setNotice(sendToChat ? "Secure link copied. Paste it into your ZizaApp Chat." : "One-hour secure link copied.");
      }
    } catch (error) {
      setNotice(`Could not create a share link: ${errorText(error)}`);
    }
  }

  async function toggleStar(file: VaultFile) {
    const { error } = await createClient()
      .from("files")
      .update({ is_starred: !file.is_starred })
      .eq("id", file.id);
    if (error) {
      setNotice(`Could not update favorite: ${error.message}`);
      return;
    }
    setFiles((current) => current.map((item) => item.id === file.id ? { ...item, is_starred: !file.is_starred } : item));
  }

  async function renameFile(file: VaultFile) {
    const name = window.prompt("Rename file", file.name)?.trim();
    if (!name || name === file.name) return;
    if (name.length > 255) {
      setNotice("File names must be 255 characters or fewer.");
      return;
    }

    const supabase = createClient();
    const newPath = createStoragePath(file.user_id, name);
    const { error: moveError } = await supabase.storage.from(STORAGE_BUCKET).move(file.storage_path, newPath);
    if (moveError) {
      setNotice(`Could not rename the stored file: ${moveError.message}`);
      return;
    }
    const { error: updateError } = await supabase.from("files").update({ name, storage_path: newPath }).eq("id", file.id);
    if (updateError) {
      const { error: rollbackError } = await supabase.storage.from(STORAGE_BUCKET).move(newPath, file.storage_path);
      setNotice(`Could not save the new name: ${updateError.message}${rollbackError ? ` Storage rollback failed: ${rollbackError.message}` : ""}`);
      return;
    }
    setFiles((current) => current.map((item) => item.id === file.id ? { ...item, name, storage_path: newPath } : item));
    if (activeFile?.id === file.id) setActiveFile((current) => current ? { ...current, name, storage_path: newPath } : current);
  }

  async function moveToTrash(file: VaultFile) {
    const { error } = await createClient().from("files").update({ deleted_at: new Date().toISOString() }).eq("id", file.id);
    if (error) {
      setNotice(`Could not move file to trash: ${error.message}`);
      return;
    }
    setFiles((current) => current.map((item) => item.id === file.id ? { ...item, deleted_at: new Date().toISOString() } : item));
    setActiveFile(null);
  }

  async function restoreFile(file: VaultFile) {
    const { error } = await createClient().from("files").update({ deleted_at: null }).eq("id", file.id);
    if (error) {
      setNotice(`Could not restore file: ${error.message}`);
      return;
    }
    setFiles((current) => current.map((item) => item.id === file.id ? { ...item, deleted_at: null } : item));
  }

  async function permanentlyDelete(file: VaultFile) {
    if (!window.confirm(`Permanently delete "${file.name}"? This cannot be undone.`)) return;
    const supabase = createClient();
    const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove([file.storage_path]);
    if (storageError) {
      setNotice(`Could not delete the stored file: ${storageError.message}`);
      return;
    }
    const { error: rowError } = await supabase.from("files").delete().eq("id", file.id);
    if (rowError) {
      setNotice(`The file was removed from storage, but its metadata could not be deleted: ${rowError.message}`);
      return;
    }
    setFiles((current) => current.filter((item) => item.id !== file.id));
    setUsedBytes((current) => Math.max(0, current - file.size_bytes));
  }

  async function signOut() {
    const { error } = await createClient().auth.signOut();
    if (error) {
      setNotice(`Could not sign out: ${error.message}`);
      return;
    }
    router.replace("/login/");
  }

  async function configurePin() {
    if (pinRecord) {
      if (window.confirm("Remove your Vault PIN lock from this device?")) {
        window.localStorage.removeItem(PIN_STORAGE_KEY);
        setPinRecord("");
        setIsLocked(false);
        setNotice("Vault PIN lock removed from this device.");
      }
      return;
    }
    const pin = window.prompt("Choose a 4–12 digit Vault PIN for this device.");
    if (!pin) return;
    if (!/^\d{4,12}$/.test(pin)) {
      setNotice("Your PIN must contain 4–12 digits.");
      return;
    }
    const salt = crypto.randomUUID();
    const digest = await hashPin(pin, salt);
    const record = `${salt}:${digest}`;
    window.localStorage.setItem(PIN_STORAGE_KEY, record);
    setPinRecord(record);
    setNotice("Vault PIN lock enabled on this device.");
  }

  async function unlockVault(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const [salt, savedDigest] = pinRecord.split(":");
    const enteredDigest = await hashPin(pinEntry, salt);
    if (enteredDigest !== savedDigest) {
      setPinError("That PIN didn’t match. Try again.");
      return;
    }
    setPinEntry("");
    setPinError("");
    setIsLocked(false);
  }

  const navItems: { key: Section; label: string; icon: ReactNode; count?: number }[] = [
    { key: "all", label: "All files", icon: <Folder /> , count: liveFiles.length },
    { key: "photos", label: "Photos & videos", icon: <ImageIcon /> },
    { key: "documents", label: "Documents", icon: <FileText /> },
    { key: "audio", label: "Audio & voice notes", icon: <AudioLines /> },
    { key: "shared", label: "Shared from chat", icon: <Share2 /> },
    { key: "starred", label: "Starred", icon: <Star /> },
    { key: "trash", label: "Trash", icon: <Trash2 />, count: trashFiles.length },
  ];

  if (isLoading) {
    return <main className="vault-loading"><span className="vault-spinner" /><p>Opening your private space…</p></main>;
  }
  if (message && !user) {
    return <main className="vault-loading"><p role="alert">{message}</p><Link href="/login/">Return to sign in</Link></main>;
  }

  return (
    <div className={`vault-shell ${theme === "dark" ? "vault-dark" : "vault-light"}`}>
      {isLocked && user ? (
        <div className="vault-lock-screen">
          <div className="vault-lock-card">
            <div className="vault-brand-mark"><ShieldCheck /></div>
            <p className="vault-eyebrow">PRIVATE BY DESIGN</p>
            <h1>Vault locked</h1>
            <p>Enter your device PIN to open your private files.</p>
            <form onSubmit={(event) => void unlockVault(event)}>
              <input autoFocus type="password" inputMode="numeric" autoComplete="current-password" maxLength={12} value={pinEntry} onChange={(event) => setPinEntry(event.target.value)} aria-label="Vault PIN" placeholder="••••••" />
              {pinError && <p role="alert" className="vault-error">{pinError}</p>}
              <button className="vault-primary-btn" type="submit"><LockKeyhole /> Unlock vault</button>
            </form>
            <button type="button" className="vault-text-btn" onClick={() => void signOut()}>Sign out instead</button>
          </div>
        </div>
      ) : (
        <>
          <aside className="vault-sidebar">
            <Link href="/vault/" className="vault-brand">
              <span className="vault-brand-mark"><ShieldCheck /></span>
              <span><strong>Ziza Vault</strong><small>Your private cloud</small></span>
            </Link>
            <button type="button" className="vault-upload-cta" onClick={() => document.getElementById("vault-file-input")?.click()}>
              <Upload /> Upload files <span>+</span>
            </button>
            <nav className="vault-navigation" aria-label="Vault sections">
              <span className="vault-section-label">LIBRARY</span>
              {navItems.map((item) => (
                <button key={item.key} type="button" className={`vault-nav-item ${section === item.key ? "active" : ""}`} onClick={() => setSection(item.key)}>
                  {item.icon}<span>{item.label}</span>{item.count !== undefined && <small>{item.count}</small>}
                </button>
              ))}
              <div className="vault-folder-heading">
                <span className="vault-section-label">FOLDERS</span>
                <button type="button" aria-label="Create folder" onClick={() => setIsCreatingFolder((value) => !value)}><FolderPlus /></button>
              </div>
              {isCreatingFolder && (
                <form className="vault-folder-form" onSubmit={(event) => void createFolder(event)}>
                  <input autoFocus value={folderName} onChange={(event) => setFolderName(event.target.value)} maxLength={255} placeholder="New folder name" aria-label="New folder name" />
                  <button type="submit" aria-label="Save folder"><Check /></button>
                </form>
              )}
              {folders.map((folder) => (
                <button key={folder.id} type="button" className={`vault-nav-item ${section === `folder:${folder.id}` ? "active" : ""}`} onClick={() => setSection(`folder:${folder.id}`)}>
                  <Folder /><span>{folder.name}</span>
                </button>
              ))}
              {!folders.length && !isCreatingFolder && <p className="vault-sidebar-empty">Your folders will appear here.</p>}
            </nav>
            <div className="vault-storage-card">
              <div className="vault-storage-title"><span><Cloud /> Storage</span><span>{isPro ? "PRO" : "FREE"}</span></div>
              <div className="vault-progress-track"><span style={{ width: `${Math.min(100, (usedBytes / quotaBytes) * 100)}%` }} /></div>
              <p>{formatBytes(usedBytes)} <span>of {isPro ? "10 GB" : "100 MB"}</span></p>
              {!isPro && <button type="button" className="vault-upgrade-link" onClick={() => setUpgradeOpen(true)}><Sparkles /> Get 10 GB with Pro</button>}
              {quotaWarning && <p className="vault-quota-warning" title={quotaWarning}>Usage estimate</p>}
            </div>
            <div className="vault-sidebar-footer"><Shield /> Encrypted connection</div>
          </aside>

          <main className={`vault-main ${isElectronWindow ? "vault-electron-main" : ""}`}>
            {isElectronWindow && (
              <div className="vault-electron-titlebar">
                <span>Ziza Vault</span>
                <div>
                  <button type="button" aria-label="Minimize window" onClick={() => window.zizaWindow?.minimize()}><Minus /></button>
                  <button type="button" aria-label="Maximize window" onClick={() => window.zizaWindow?.toggleMaximize()}><Square /></button>
                  <button type="button" aria-label="Close window" onClick={() => window.zizaWindow?.close()}><X /></button>
                </div>
              </div>
            )}
            <header className="vault-topbar">
              <div className="vault-breadcrumb"><span>My Vault</span><ChevronRight /><strong>{title}</strong></div>
              <div className="vault-top-actions">
                <label className="vault-search"><Search /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search your files…" aria-label="Search files" /><kbd>⌘ K</kbd></label>
                <button type="button" className="vault-icon-btn" onClick={() => setTheme((value) => value === "dark" ? "light" : "dark")} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>{theme === "dark" ? <Sun /> : <Moon />}</button>
                <button type="button" className="vault-icon-btn" onClick={() => void configurePin()} aria-label={pinRecord ? "Remove device PIN lock" : "Set a device PIN lock"}><LockKeyhole /></button>
                <button type="button" className="vault-profile-button" title={user?.email ?? "Account"}><span>{(user?.email?.[0] ?? "Z").toUpperCase()}</span><strong>{user?.email ?? "Ziza account"}</strong></button>
                <button type="button" className="vault-icon-btn" onClick={() => void signOut()} aria-label="Sign out"><LogOut /></button>
                <button type="button" className="vault-hamburger vault-icon-btn" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>{menuOpen ? <X /> : <Menu />}</button>
              </div>
            </header>

            {menuOpen && (
              <>
                <div className="vault-drawer-backdrop" aria-hidden="true" onClick={() => setMenuOpen(false)} />
                <nav className="vault-mobile-drawer" aria-label="Mobile navigation">
                  <div className="vault-drawer-header">
                    <span className="vault-brand">
                      <span className="vault-brand-mark"><ShieldCheck /></span>
                      <span><strong>Ziza Vault</strong><small>Your private cloud</small></span>
                    </span>
                    <button type="button" className="vault-icon-btn" aria-label="Close menu" onClick={() => setMenuOpen(false)}><X /></button>
                  </div>
                  <div className="vault-drawer-nav">
                    {navItems.map((item) => (
                      <button key={item.key} type="button" className={`vault-nav-item ${section === item.key ? "active" : ""}`} onClick={() => { setSection(item.key); setMenuOpen(false); }}>
                        {item.icon}<span>{item.label}</span>{item.count !== undefined && <small>{item.count}</small>}
                      </button>
                    ))}
                  </div>
                  <div className="vault-drawer-footer">
                    {!isPro && (
                      <button type="button" className="vault-upgrade-link vault-drawer-upgrade" onClick={() => { setUpgradeOpen(true); setMenuOpen(false); }}>
                        <Sparkles /> Get 10 GB with Pro
                      </button>
                    )}
                    <button type="button" className="vault-nav-item" onClick={() => { setTheme((v) => v === "dark" ? "light" : "dark"); }}>
                      {theme === "dark" ? <Sun /> : <Moon />}<span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
                    </button>
                    <button type="button" className="vault-nav-item vault-drawer-signout" onClick={() => { void signOut(); setMenuOpen(false); }}>
                      <LogOut /><span>Sign out</span>
                    </button>
                  </div>
                </nav>
              </>
            )}

            <section className="vault-content">
              <div className="vault-page-heading">
                <div><p className="vault-eyebrow">YOUR SPACE, PROTECTED</p><h1>{title}</h1><p>{visibleFiles.length} {visibleFiles.length === 1 ? "item" : "items"} · {formatBytes(usedBytes)} used</p></div>
                {section === "trash" && trashFiles.length > 0 && <button type="button" className="vault-secondary-btn" onClick={() => trashFiles.forEach((file) => void permanentlyDelete(file))}><Trash2 /> Empty trash</button>}
              </div>
              {message && <div role="alert" className="vault-alert">{message}<button type="button" onClick={() => user && void refreshVault(user.id)}>Retry</button></div>}
              {notice && <div role="status" className="vault-notice">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}><X /></button></div>}
              {quotaWarning && <p className="vault-inline-warning">{quotaWarning}</p>}

              {visibleFiles.length ? (
                <div className="vault-file-grid">
                  {visibleFiles.map((file) => (
                    <VaultFileCard key={file.id} file={file} onOpen={() => void openFile(file)} onStar={() => void toggleStar(file)} onDownload={() => void downloadFile(file)} onRename={() => void renameFile(file)} onShare={() => void shareFile(file)} onDelete={() => void moveToTrash(file)} onRestore={() => void restoreFile(file)} onPermanentDelete={() => void permanentlyDelete(file)} isTrash={section === "trash"} />
                  ))}
                </div>
              ) : (
                <div className="vault-empty-state">
                  <div className="vault-empty-icon">{section === "trash" ? <Trash2 /> : section === "shared" ? <Share2 /> : <Folder />}</div>
                  <h2>{section === "shared" ? "Nothing shared from chat yet" : section === "trash" ? "Trash is empty" : search ? "No files found" : "Your space is ready"}</h2>
                  <p>{section === "shared" ? "Files shared to your vault from ZizaApp Chat will show up here." : section === "trash" ? "Deleted files stay here until you permanently remove them." : "Upload a file or create a folder to make this space yours."}</p>
                  {section === "all" && <button type="button" className="vault-primary-btn" onClick={() => document.getElementById("vault-file-input")?.click()}><Upload /> Upload your first file</button>}
                </div>
              )}
              <div className="vault-upload-wrap"><FileUploader remainingBytes={remainingBytes} onUploadComplete={async () => { if (user) await refreshVault(user.id); }} /></div>
            </section>
          </main>
        </>
      )}

      {activeFile && (
        <div className="vault-preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setActiveFile(null); }}>
          <section className="vault-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="preview-title">
            <header><div><h2 id="preview-title">{activeFile.name}</h2><p>{formatBytes(activeFile.size_bytes)} · {new Date(activeFile.created_at).toLocaleDateString()}</p></div><button type="button" className="vault-icon-btn" onClick={() => setActiveFile(null)} aria-label="Close preview"><X /></button></header>
            <div className="vault-preview-stage">
              {isPreviewLoading ? <span className="vault-spinner" /> :
                categoryOf(activeFile) === "image" ? <Image src={previewUrl} alt={activeFile.name} width={1600} height={1200} unoptimized /> :
                categoryOf(activeFile) === "video" ? <video src={previewUrl} controls autoPlay /> :
                categoryOf(activeFile) === "audio" ? <div className="vault-audio-preview"><Music2 /><p>{activeFile.name}</p><audio src={previewUrl} controls /></div> :
                activeFile.content_type === "application/pdf" ? <iframe src={previewUrl} title={activeFile.name} /> :
                <div className="vault-preview-unavailable"><FileText /><p>Preview isn’t available for this file type.</p><button type="button" className="vault-secondary-btn" onClick={() => void downloadFile(activeFile)}><ArrowDownToLine /> Download</button></div>}
            </div>
            <footer>
              <button type="button" className="vault-secondary-btn" onClick={() => void downloadFile(activeFile)}><ArrowDownToLine /> Download</button>
              <button type="button" className="vault-secondary-btn" onClick={() => void shareFile(activeFile)}><Share2 /> Copy share link</button>
              <button type="button" className="vault-secondary-btn" onClick={() => void shareFile(activeFile, true)}><Share2 /> Send to chat</button>
              <button type="button" className="vault-secondary-btn" onClick={() => void renameFile(activeFile)}><File /> Rename</button>
              <button type="button" className="vault-danger-btn" onClick={() => void moveToTrash(activeFile)}><Trash2 /> Delete</button>
            </footer>
          </section>
        </div>
      )}
      {upgradeOpen && user && <UpgradeProModal email={user.email ?? ""} onClose={() => setUpgradeOpen(false)} onSuccess={() => refreshVault(user.id)} />}
    </div>
  );
}

function VaultFileCard({
  file,
  onOpen,
  onStar,
  onDownload,
  onRename,
  onShare,
  onDelete,
  onRestore,
  onPermanentDelete,
  isTrash,
}: {
  file: VaultFile;
  onOpen: () => void;
  onStar: () => void;
  onDownload: () => void;
  onRename: () => void;
  onShare: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onPermanentDelete: () => void;
  isTrash: boolean;
}) {
  const [thumbnail, setThumbnail] = useState("");
  const kind = categoryOf(file);
  useEffect(() => {
    if (kind !== "image") return;
    let active = true;
    void createClient().storage.from(STORAGE_BUCKET).createSignedUrl(file.storage_path, 300).then(({ data, error }) => {
      if (active && !error) setThumbnail(data.signedUrl);
    });
    return () => { active = false; };
  }, [file.storage_path, kind]);

  const Icon = kind === "image" ? ImageIcon : kind === "video" ? Video : kind === "audio" ? AudioLines : kind === "document" ? FileText : File;
  return (
    <article className="vault-file-card">
      <button type="button" className="vault-file-art" onClick={onOpen} aria-label={`Preview ${file.name}`}>
        {thumbnail ? <Image src={thumbnail} alt="" width={400} height={300} unoptimized /> : <span className={`vault-file-icon ${kind}`}><Icon /></span>}
        {kind === "video" && <span className="vault-video-badge"><Video /></span>}
        <span className="vault-art-hover"><span>Open file <ChevronRight /></span></span>
      </button>
      <div className="vault-file-details">
        <div className="vault-file-copy"><button type="button" onClick={onOpen} title={file.name}>{file.name}</button><p>{formatBytes(file.size_bytes)} <span>·</span> {new Date(file.created_at).toLocaleDateString()}</p></div>
        <details className="vault-file-menu">
          <summary aria-label={`Actions for ${file.name}`}><MoreHorizontal /></summary>
          <div className="vault-menu-options">
            {isTrash ? <><button type="button" onClick={onRestore}>Restore</button><button type="button" onClick={onPermanentDelete}>Delete permanently</button></> :
              <><button type="button" onClick={onStar}><Star /> {file.is_starred ? "Remove star" : "Add star"}</button><button type="button" onClick={onShare}><Share2 /> Copy share link</button><button type="button" onClick={onDownload}><ArrowDownToLine /> Download</button><button type="button" onClick={onRename}>Rename</button><button type="button" onClick={onDelete}><Trash2 /> Move to trash</button></>}
          </div>
        </details>
      </div>
      {file.is_starred && !isTrash && <span className="vault-star-indicator" aria-label="Starred"><Star fill="currentColor" /></span>}
    </article>
  );
}
