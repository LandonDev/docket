// A proof of tc-office's delete and rename on real Windows (docs/agents/work-files.md "The held act"), compiled with
// TcOffice.cs by scripts/proof-tc-office-files.sh and run in the Windows rig as tcuser. Dummy files only, named
// "TempCode proof …", under a stand-in OneDrive mount (a provider row in HKCU, removed after). C# 5, as TcOffice.cs.
//
// The rig has no OneDrive sign-in, so a cloud folder's delete (Windows deletes, names no bin entry) is made by the
// helper's own seams at the shell's boundary: RecycleBin.Send and Guest.UnderSyncRoot. Everything else is Windows.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using TcOffice;

namespace TcOfficeProof {

public static class Proof {
  const string Provider = @"Software\SyncEngines\Providers\OneDrive\TempCodeProof";
  static int failed;
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

  static void Say(string step, bool ok, object got) {
    if (!ok) failed++;
    Console.WriteLine(Json.Serialize(new Dictionary<string, object> { { "step", step }, { "ok", ok }, { "got", got } }));
  }

  static Dictionary<string, object> Args(params object[] kv) {
    var d = new Dictionary<string, object>();
    for (var i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
    return d;
  }

  // One verb as the host asks it: its answer, or its refusal as "code: words".
  static object Ask(string verb, Dictionary<string, object> a, out string refused) {
    refused = null;
    try { return Guest.Run(verb, a); } catch (Refusal r) { refused = r.Code + ": " + r.Message; return null; }
  }
  static void Icacls(string args) {
    using (var p = Process.Start(new ProcessStartInfo("icacls.exe", args) { UseShellExecute = false, CreateNoWindow = true })) p.WaitForExit(15000);
  }
  static string Op() { return "proof-" + Guid.NewGuid().ToString("N"); }
  static object Field(object o, string key) { var d = o as Dictionary<string, object>; return d != null && d.ContainsKey(key) ? d[key] : null; }

  // A program that keeps something under `dir` open until it is killed.
  static Process Holder(string file, string args) {
    var p = Process.Start(new ProcessStartInfo(file, args) { UseShellExecute = false, CreateNoWindow = true });
    Thread.Sleep(2500);
    return p;
  }
  // The holder and what it started (cmd's ping keeps the folder it works in).
  static void End(Process p) {
    try { using (var k = Process.Start(new ProcessStartInfo("taskkill.exe", "/T /F /PID " + p.Id) { UseShellExecute = false, CreateNoWindow = true })) k.WaitForExit(10000); } catch (Exception) { }
    try { p.WaitForExit(5000); } catch (Exception) { }
  }

  // Explorer's own way to rename: the shell's file operation, for comparison with MoveFileEx.
  static string ShellRename(string path, string name) {
    string said = null;
    var t = new Thread(() => {
      try {
        var iid = typeof(RecycleBin.IShellItem).GUID;
        RecycleBin.IShellItem item;
        SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item);
        var op = (RecycleBin.IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
        op.SetOperationFlags(0x4 | 0x10 | 0x400);  // silent, no questions, no error windows
        op.RenameItem(item, name, null);
        try { op.PerformOperations(); said = op.GetAnyOperationsAborted() ? "aborted" : "done"; } catch (COMException e) { said = "0x" + ((uint)e.ErrorCode).ToString("X8"); }
      } catch (Exception e) { said = e.GetType().Name + ": " + e.Message; }
    });
    t.SetApartmentState(ApartmentState.STA);
    t.Start();
    t.Join();
    return said;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SyncRegistration {
    public uint Size;
    [MarshalAs(UnmanagedType.LPWStr)] public string Name;
    [MarshalAs(UnmanagedType.LPWStr)] public string Version;
    public IntPtr RootIdentity; public uint RootIdentityLength;
    public IntPtr FileIdentity; public uint FileIdentityLength;
    public Guid Id;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct SyncPolicies { public uint Size; public ushort Hydration, HydrationModifier, Population, PopulationModifier; public uint InSync, HardLink, Placeholders; }
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] static extern int CfRegisterSyncRoot(string path, ref SyncRegistration registration, ref SyncPolicies policies, int flags);
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] static extern int CfUnregisterSyncRoot(string path);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [In] ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out RecycleBin.IShellItem item);

  // The proof's folder gone, read-only marks and all.
  static void Wipe(string root) {
    if (!Directory.Exists(root)) return;
    foreach (var d in Directory.GetDirectories(root, "*", SearchOption.AllDirectories)) File.SetAttributes(d, FileAttributes.Directory);
    Directory.Delete(root, true);
  }

  public static int Main(string[] argv) {
    var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "TempCode proof library");
    Wipe(root);
    Directory.CreateDirectory(root);
    using (var k = Registry.CurrentUser.CreateSubKey(Provider)) { k.SetValue("MountPoint", root); k.SetValue("LibraryType", "teamsite"); }
    try {
      Deletes(root);
      Proven(root);
      NoMaking(root);
      CaseOnly(root);
      Renames(root);
      Carries(root);
      Journal(root);
    } finally {
      Registry.CurrentUser.DeleteSubKeyTree(Provider, false);
      Wipe(root);
    }
    Console.WriteLine(failed == 0 ? "PROOF OK" : "PROOF FAILED " + failed);
    return failed;
  }

  static void Deletes(string root) {
    string no;
    // A plain folder's delete: the real shell, to the real Recycle Bin, which says where it lies.
    var a = Path.Combine(root, "TempCode proof local.txt");
    File.WriteAllText(a, "local");
    var got = Ask("files.recycle", Args("path", a, "op", Op()), out no);
    var bin = Field(got, "bin") as string ?? "";
    Say("a local delete answers its Recycle Bin entry", no == null && bin.StartsWith(@"C:\$Recycle.Bin\", StringComparison.OrdinalIgnoreCase) && Field(got, "gone") == null && !File.Exists(a), got ?? no);

    // The sound test for a cloud's folder, on a folder no cloud registered: no sync root.
    Say("a folder no cloud syncs is under no sync root", !Guest.UnderSyncRoot(root), Guest.UnderSyncRoot(root));

    // The same test where a cloud has registered the folder as its sync root with Windows' cloud filter (as OneDrive does
    // for each library it syncs): a stand-in provider, registered and never connected, then taken away.
    var synced = Path.Combine(root, "TempCode proof sync root");
    Directory.CreateDirectory(Path.Combine(synced, "inside"));
    var reg = new SyncRegistration { Size = (uint)Marshal.SizeOf(typeof(SyncRegistration)), Name = "TempCodeProof", Version = "1.0", Id = Guid.NewGuid() };
    var pol = new SyncPolicies { Size = (uint)Marshal.SizeOf(typeof(SyncPolicies)), Hydration = 2, Population = 2 };
    var made = CfRegisterSyncRoot(synced, ref reg, ref pol, 0);
    try {
      Say("a folder a cloud registered is under a sync root, and a folder inside it too", made == 0 && Guest.UnderSyncRoot(synced) && Guest.UnderSyncRoot(Path.Combine(synced, "inside")) && !Guest.UnderSyncRoot(root), "0x" + made.ToString("X8"));
    } finally { CfUnregisterSyncRoot(synced); }

    // The seams: Windows deletes it and names no bin entry, as in a folder OneDrive syncs.
    var shell = RecycleBin.Send;
    var probe = Guest.UnderSyncRoot;
    try {
      RecycleBin.Send = p => { File.Delete(p); return null; };
      Guest.UnderSyncRoot = d => true;
      var b = Path.Combine(root, "TempCode proof cloud.docx");
      File.WriteAllText(b, "cloud");
      got = Ask("files.recycle", Args("path", b, "op", Op()), out no);
      Say("a cloud folder's delete with no bin entry is done, in the Teams site's bin online", no == null && (Field(got, "gone") as string) == "team" && !File.Exists(b), got ?? no);

      Guest.UnderSyncRoot = d => false;
      var c = Path.Combine(root, "TempCode proof plain.docx");
      File.WriteAllText(c, "plain");
      got = Ask("files.recycle", Args("path", c, "op", Op()), out no);
      Say("no sync root: done, and said deleted with no bin entry on this PC", no == null && (Field(got, "gone") as string) == "pc" && !File.Exists(c), got ?? no);

      // The sync engine finishes the delete a moment after the shell's answer: looked at again until it has.
      Guest.UnderSyncRoot = d => true;
      var late = Path.Combine(root, "TempCode proof late.mp4");
      File.WriteAllText(late, "late");
      RecycleBin.Send = p => { ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(1500); File.Delete(p); }); return null; };
      var clock = Stopwatch.StartNew();
      got = Ask("files.recycle", Args("path", late, "op", Op()), out no);
      Say("a delete that leaves the folder 1.5 s after the shell's answer is done", no == null && (Field(got, "gone") as string) == "team" && clock.ElapsedMilliseconds >= 1400, new object[] { got ?? no, clock.ElapsedMilliseconds });

      // Windows said done, named no entry, and the thing stayed: nothing went.
      RecycleBin.Send = p => null;
      Guest.GoneWait = 1500;
      var d0 = Path.Combine(root, "TempCode proof stays.txt");
      File.WriteAllText(d0, "stays");
      got = Ask("files.recycle", Args("path", d0, "op", Op()), out no);
      Say("a delete Windows called done whose thing stayed changed nothing", got == null && no != null && no.StartsWith("busy: Windows did not delete TempCode proof stays.txt: it is still in its folder. Nothing changed.") && File.Exists(d0), no);
    } finally {
      RecycleBin.Send = shell;
      Guest.UnderSyncRoot = probe;
      Guest.GoneWait = 10000;
    }
  }

  // A copy from another computer: pieces staged outside OneDrive's folders, landed whole only on a matching sha256.
  static void Carries(string root) {
    string no;
    var data = new byte[5 * 1024 * 1024 + 11];
    for (var i = 0; i < data.Length; i += 997) data[i] = (byte)(i % 251);
    string sha;
    using (var h = System.Security.Cryptography.SHA256.Create()) sha = BitConverter.ToString(h.ComputeHash(data)).Replace("-", "").ToLowerInvariant();
    var piece = 4 * 1024 * 1024;
    var op = "tc-carry:" + Op() + ":0";
    var first = new byte[piece];
    Array.Copy(data, first, piece);
    var rest = new byte[data.Length - piece];
    Array.Copy(data, piece, rest, 0, rest.Length);
    var to = Path.Combine(root, "TempCode proof roster.xlsx");
    Ask("files.carry", Args("op", op, "offset", 0, "data", Convert.ToBase64String(first)), out no);
    // The same piece sent again after a lost answer is taken as sent.
    var again = Ask("files.carry", Args("op", op, "offset", 0, "data", Convert.ToBase64String(first)), out no);
    var staged = Ask("files.carry", Args("op", op, "offset", piece, "data", Convert.ToBase64String(rest)), out no);
    Say("pieces are staged in order, one sent twice taken once, and nothing is in the folder", no == null && Convert.ToInt64(Field(again, "size")) == piece && Convert.ToInt64(Field(staged, "size")) == data.Length && !File.Exists(to), staged ?? no);
    var wrong = Ask("files.land", Args("op", op, "dir", root, "name", "TempCode proof roster.xlsx", "size", data.Length, "sha256", new string('0', 64)), out no);
    Say("a sha256 that does not match lands nothing", wrong == null && no != null && no.Contains("not the file's") && !File.Exists(to), no);
    var op2 = "tc-carry:" + Op() + ":0";
    Ask("files.carry", Args("op", op2, "offset", 0, "data", Convert.ToBase64String(first)), out no);
    Ask("files.carry", Args("op", op2, "offset", piece, "data", Convert.ToBase64String(rest)), out no);
    var landed = Ask("files.land", Args("op", op2, "dir", root, "name", "TempCode proof roster.xlsx", "size", data.Length, "sha256", sha), out no);
    var back = File.Exists(to) ? File.ReadAllBytes(to) : new byte[0];
    Say("the whole lands under its exact name, byte for byte", no == null && back.Length == data.Length && Convert.ToBase64String(back) == Convert.ToBase64String(data), landed ?? no);
    string sha3;
    using (var h = System.Security.Cryptography.SHA256.Create()) sha3 = BitConverter.ToString(h.ComputeHash(rest)).Replace("-", "").ToLowerInvariant();
    var op3 = "tc-carry:" + Op() + ":0";
    Ask("files.carry", Args("op", op3, "offset", 0, "data", Convert.ToBase64String(rest)), out no);
    Ask("files.land", Args("op", op3, "dir", root, "name", "TempCode proof roster.xlsx", "size", rest.Length, "sha256", sha3), out no);
    Say("a name taken in the folder refuses, the file there left as it was", no != null && no.Contains("already there") && File.ReadAllBytes(to).Length == data.Length, no);
    var carry = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"tc-office\carry");
    var op4 = "tc-carry:" + Op() + ":0";
    Ask("files.carry", Args("op", op4, "offset", 0, "data", Convert.ToBase64String(rest)), out no);
    var before = Directory.GetFiles(carry, "*.part").Length;
    Ask("files.unstage", Args("op", op4), out no);
    Ask("files.unstage", Args("op", op3), out no);
    Say("a copy that stopped lets go of what it staged", Directory.GetFiles(carry, "*.part").Length == before - 2, new object[] { before, Directory.GetFiles(carry, "*.part").Length });
  }

  // His Undo's way back (`expectId`, `intoId`, Sol R5-S1): the identity the helper reports is the volume's serial and the
  // file id, read on a handle; a rename or a move checks both on the handles it writes through, and refuses another.
  static void Proven(string root) {
    string no;
    var a = Path.Combine(root, "TempCode proof proven");
    Directory.CreateDirectory(a);
    var into = Path.Combine(root, "TempCode proof proven into");
    Directory.CreateDirectory(into);
    var stat = Ask("files.stat", Args("path", a), out no) as Dictionary<string, object>;
    var id = Field(stat, "fileId") as string;
    var intoId = Field(Ask("files.stat", Args("path", into), out no), "fileId") as string;
    Say("a folder's identity is its volume and file id, read on a handle", id != null && System.Text.RegularExpressions.Regex.IsMatch(id, "^[0-9a-f]{16}:[0-9a-f]{32}$") && intoId != null && id != intoId, new object[] { id, intoId });

    var got = Ask("files.rename", Args("path", a, "name", "TempCode proof proven 2", "op", Op(), "expectId", id), out no);
    var renamed = Path.Combine(root, "TempCode proof proven 2");
    Say("the very folder renames through its checked handle, keeps its id, and the answer names the folder it stayed in", no == null && Directory.Exists(renamed) && Field(Field(got, "entry"), "fileId") as string == id && Field(got, "fromId") is string, got ?? no);

    // Another folder made in its place at once, of the same name: NTFS may give it the old one's creation time; its id is its own.
    Directory.Move(renamed, Path.Combine(root, "TempCode proof proven aside"));
    Directory.CreateDirectory(renamed);
    var sameTime = Directory.GetCreationTimeUtc(renamed) == Directory.GetCreationTimeUtc(Path.Combine(root, "TempCode proof proven aside"));
    got = Ask("files.rename", Args("path", renamed, "name", "TempCode proof proven 3", "op", Op(), "expectId", id), out no);
    Say("a folder made in its place is refused by its id, nothing renamed (whatever its creation time)", got == null && no != null && no.EndsWith("is not the one the change moved, so nothing was done.") && Directory.Exists(renamed) && !Directory.Exists(Path.Combine(root, "TempCode proof proven 3")), new object[] { no, sameTime });

    // A file deleted and made again at once at its name: NTFS's tunnelling gives the new one the old one's creation time.
    var t = Path.Combine(root, "TempCode proof tunnel.txt");
    File.WriteAllText(t, "first");
    var tid = Field(Ask("files.stat", Args("path", t), out no), "fileId") as string;
    var born = File.GetCreationTimeUtc(t);
    File.Delete(t);
    File.WriteAllText(t, "second");
    var tunnelled = File.GetCreationTimeUtc(t) == born;
    got = Ask("files.rename", Args("path", t, "name", "TempCode proof tunnel 2.txt", "op", Op(), "expectId", tid), out no);
    Say("a file made again at its name, with the old one's creation time, is refused by its file id", tunnelled && got == null && no != null && no.EndsWith("is not the one the change moved, so nothing was done.") && File.Exists(t), new object[] { tunnelled, no });

    // A file saved in place keeps its id and moves on its version: held to the version it had, it is refused (Sol R6-S1).
    var v = Path.Combine(root, "TempCode proof saved.txt");
    File.WriteAllText(v, "first");
    var vstat = Ask("files.stat", Args("path", v), out no) as Dictionary<string, object>;
    var vid = Field(vstat, "fileId") as string;
    var held = Convert.ToInt64(Field(vstat, "size")) + ":" + Convert.ToInt64(Field(vstat, "modified")) + ":";
    Thread.Sleep(50);
    File.AppendAllText(v, " and saved by a co-worker");
    var stillId = Field(Ask("files.stat", Args("path", v), out no), "fileId") as string == vid;
    got = Ask("files.rename", Args("path", v, "name", "TempCode proof saved 2.txt", "op", Op(), "expectId", vid, "expect", held), out no);
    Say("a file saved since keeps its id and is refused by the version on its handle, nothing renamed", stillId && got == null && no != null && no.EndsWith("is not the one the change moved, so nothing was done.") && File.Exists(v), new object[] { stillId, no });
    got = Ask("files.rename", Args("path", v, "name", "TempCode proof saved 2.txt", "op", Op(), "expectId", vid, "expect", Convert.ToInt64(Field(Ask("files.stat", Args("path", v), out no), "size")) + ":" + Convert.ToInt64(Field(Ask("files.stat", Args("path", v), out no), "modified")) + ":"), out no);
    Say("held to the version it has now, it renames", no == null && File.Exists(Path.Combine(root, "TempCode proof saved 2.txt")), got ?? no);

    // The receipt is the moved thing's own handle's (Sol R6-S4): sync empties the new name, or puts another folder there,
    // before the read-back.
    var r = Path.Combine(root, "TempCode proof receipt");
    Directory.CreateDirectory(r);
    var rid = Field(Ask("files.stat", Args("path", r), out no), "fileId") as string;
    var named = Path.Combine(root, "TempCode proof receipt 2");
    Guest.AfterMove = (to) => { Guest.AfterMove = null; Directory.Move(to, Path.Combine(root, "TempCode proof receipt aside")); };
    got = Ask("files.rename", Args("path", r, "name", "TempCode proof receipt 2", "op", Op()), out no);
    Say("a name emptied before the read-back answers the moved folder's own receipt, unlisted", no == null && Field(got, "unlisted") is bool && Field(Field(got, "entry"), "fileId") as string == rid, got ?? no);
    var r2 = Path.Combine(root, "TempCode proof receipt aside");
    Guest.AfterMove = (to) => { Guest.AfterMove = null; Directory.Move(to, Path.Combine(root, "TempCode proof receipt aside 2")); Directory.CreateDirectory(to); };
    got = Ask("files.rename", Args("path", r2, "name", "TempCode proof receipt 3", "op", Op()), out no);
    var r3 = Path.Combine(root, "TempCode proof receipt 3");
    Say("another folder at the name before the read-back: the receipt is still the moved one's, unlisted", no == null && Field(got, "unlisted") is bool && Field(Field(got, "entry"), "fileId") as string == rid && Field(Ask("files.stat", Args("path", r3), out no), "fileId") as string != rid, got ?? no);
    Guest.AfterMove = null;
    // A co-worker's save of the same file right after the rename keeps its id: the receipt is still the write's own size
    // and time, never the listing's (Sol R7-S4).
    var sv = Path.Combine(root, "TempCode proof receipt save.txt");
    File.WriteAllText(sv, "first");
    var svs = Ask("files.stat", Args("path", sv), out no) as Dictionary<string, object>;
    Guest.AfterMove = (to) => {
      Guest.AfterMove = null;
      Thread.Sleep(50);
      // As an editor saves while the helper still holds the thing's handle (it shares delete).
      using (var fs = new FileStream(to, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete)) { var b = System.Text.Encoding.UTF8.GetBytes(" and saved by a co-worker"); fs.Write(b, 0, b.Length); }
    };
    got = Ask("files.rename", Args("path", sv, "name", "TempCode proof receipt save 2.txt", "op", Op()), out no);
    Guest.AfterMove = null;
    var svNow = Ask("files.stat", Args("path", Path.Combine(root, "TempCode proof receipt save 2.txt")), out no) as Dictionary<string, object>;
    var re = Field(got, "entry");
    Say("a same-id save right after the rename is no part of the receipt: its size and time are the write's, the listing's moved on", Field(got, "unlisted") == null && Convert.ToInt64(Field(re, "size")) == Convert.ToInt64(Field(svs, "size")) && Convert.ToInt64(Field(re, "modified")) == Convert.ToInt64(Field(svs, "modified")) && Field(re, "fileId") as string == Field(svs, "fileId") as string && Convert.ToInt64(Field(svNow, "size")) != Convert.ToInt64(Field(svs, "size")), new object[] { got, svNow });

    // A look Windows refuses (access denied) is a read that did not answer, never "not found" (Sol R6-S5).
    var d = Path.Combine(root, "TempCode proof denied");
    Directory.CreateDirectory(d);
    File.WriteAllText(Path.Combine(d, "inside.txt"), "x");
    Icacls("\"" + d + "\" /deny \"" + Environment.UserName + "\":(RX)");
    try {
      Ask("files.stat", Args("path", Path.Combine(d, "inside.txt")), out no);
      Say("a file Windows will not let the helper look at answers failed, not not-found", no != null && no.StartsWith("failed: Windows could not read") && no.Contains("(error 5)"), no);
    } finally { Icacls("\"" + d + "\" /remove:d \"" + Environment.UserName + "\""); }
    Ask("files.stat", Args("path", Path.Combine(root, "TempCode proof none.txt")), out no);
    Say("a file that is not there answers not-found", no != null && no.StartsWith("not-found:"), no);

    // A move into a folder by its id: the right folder takes it; another at that name refuses it.
    var f = Path.Combine(root, "TempCode proof proven.txt");
    File.WriteAllText(f, "proven");
    var fid = Field(Ask("files.stat", Args("path", f), out no), "fileId") as string;
    got = Ask("files.move", Args("path", f, "dir", into, "op", Op(), "expectId", fid, "intoId", intoId), out no);
    Say("a file moves into the very folder named, through its handles", no == null && File.Exists(Path.Combine(into, "TempCode proof proven.txt")), got ?? no);
    var back = Path.Combine(into, "TempCode proof proven.txt");
    Directory.Move(into, Path.Combine(root, "TempCode proof proven into aside"));
    Directory.CreateDirectory(into);
    File.WriteAllText(f, "theirs");
    got = Ask("files.move", Args("path", f, "dir", into, "op", Op(), "intoId", intoId), out no);
    Say("a folder put at that name since is refused by its id, nothing moved", got == null && no != null && no.EndsWith("is not the one the change moved, so nothing was done.") && File.Exists(f) && !File.Exists(Path.Combine(into, "TempCode proof proven.txt")), no);
  }

  // A folder that lets him list and move out but not make (Sol R6-S8): the helper's holds on the mount and the source ask
  // only to read, so the move goes, and Windows' own check at the change still refuses what the folder denies.
  static void NoMaking(string root) {
    string no;
    var src = Path.Combine(root, "TempCode proof no making");
    var dst = Path.Combine(root, "TempCode proof no making into");
    Directory.CreateDirectory(src);
    Directory.CreateDirectory(dst);
    var f = Path.Combine(src, "out.txt");
    File.WriteAllText(f, "out");
    var sub = Path.Combine(src, "Out folder");
    Directory.CreateDirectory(sub);
    var fid = Field(Ask("files.stat", Args("path", f), out no), "fileId") as string;
    var sid = Field(Ask("files.stat", Args("path", sub), out no), "fileId") as string;
    var did = Field(Ask("files.stat", Args("path", dst), out no), "fileId") as string;
    var me = "\"" + Environment.UserName + "\"";
    // Add file (WD) and add subfolder (AD) denied on the source and on the mount itself, for this folder alone.
    Icacls("\"" + src + "\" /deny " + me + ":(WD,AD)");
    Icacls("\"" + root + "\" /deny " + me + ":(WD,AD)");
    try {
      var made = true;
      try { File.WriteAllText(Path.Combine(src, "made.txt"), "x"); } catch (UnauthorizedAccessException) { made = false; }
      var got = Ask("files.move", Args("path", f, "dir", dst, "op", Op(), "expectId", fid, "intoId", did), out no);
      Say("a file moves out of a folder that denies making, its mount denying it too, checked on its handles", !made && no == null && File.Exists(Path.Combine(dst, "out.txt")) && !File.Exists(f) && Field(got, "fromId") is string, got ?? no);
      got = Ask("files.move", Args("path", sub, "dir", dst, "op", Op(), "expectId", sid, "intoId", did), out no);
      Say("a folder moves out of it the same", no == null && Directory.Exists(Path.Combine(dst, "Out folder")) && !Directory.Exists(sub), got ?? no);
      got = Ask("files.rename", Args("path", Path.Combine(dst, "out.txt"), "name", "out 2.txt", "op", Op()), out no);
      Say("a rename in a folder that allows it still goes, under a mount that denies making", no == null && File.Exists(Path.Combine(dst, "out 2.txt")), got ?? no);
      got = Ask("files.move", Args("path", Path.Combine(dst, "out 2.txt"), "dir", src, "op", Op()), out no);
      Say("a move into the folder that denies making is refused by Windows at the move, nothing moved", got == null && no != null && no.Contains("may not add to TempCode proof no making.") && File.Exists(Path.Combine(dst, "out 2.txt")), no);
    } finally {
      Icacls("\"" + root + "\" /remove:d " + me);
      Icacls("\"" + src + "\" /remove:d " + me);
    }
  }

  // The exact names a folder lists (Windows keeps each name's capitals as given).
  static bool Lists(string dir, string name) {
    foreach (var e in Directory.GetFileSystemEntries(dir)) if (Path.GetFileName(e) == name) return true;
    return false;
  }
  // A thing opened with no sharing at all: the helper's own open of it fails with a sharing violation until it is closed.
  static Microsoft.Win32.SafeHandles.SafeFileHandle Blocked(string path) {
    return CreateFileW(path, 0x80000000, 0, IntPtr.Zero, 3, 0x02000000 | 0x00200000, IntPtr.Zero);
  }

  // A change of capitals alone goes through the thing's own checked handle, as any rename (Sol R7-S2): it keeps the
  // thing, the version and identity hold it, and a replacement put at the name while Windows refuses for a moment is
  // refused on the next try, nothing renamed.
  static void CaseOnly(string root) {
    string no;
    var a = Path.Combine(root, "TempCode proof case");
    Directory.CreateDirectory(a);
    var id = Field(Ask("files.stat", Args("path", a), out no), "fileId") as string;
    var got = Ask("files.rename", Args("path", a, "name", "TEMPCODE PROOF CASE", "op", Op()), out no);
    var upper = Path.Combine(root, "TEMPCODE PROOF CASE");
    Say("a change of capitals alone renames the very folder through its handle and keeps its id", no == null && Lists(root, "TEMPCODE PROOF CASE") && !Lists(root, "TempCode proof case") && Field(Field(got, "entry"), "fileId") as string == id, got ?? no);

    // His Undo back to the old capitals: Windows refuses the first try (the folder open elsewhere with no sharing); before
    // the next, sync moves it aside and puts a teammate's folder at the name.
    var block = Blocked(upper);
    var swapped = false;
    Guest.BeforeRetry = (path) => {
      Guest.BeforeRetry = null;
      block.Dispose();
      Directory.Move(upper, Path.Combine(root, "TempCode proof case aside"));
      Directory.CreateDirectory(upper);
      File.WriteAllText(Path.Combine(upper, "theirs.txt"), "theirs");
      swapped = true;
    };
    try {
      got = Ask("files.rename", Args("path", upper, "name", "TempCode proof case", "op", Op(), "expectId", id), out no);
    } finally { Guest.BeforeRetry = null; block.Dispose(); }
    Say("a replacement put at the name during the retry is refused on the next try by its id: the teammate's folder keeps its capitals", swapped && got == null && no != null && no.EndsWith("is not the one the change moved, so nothing was done.") && Lists(root, "TEMPCODE PROOF CASE") && !Lists(root, "TempCode proof case") && File.Exists(Path.Combine(upper, "theirs.txt")), new object[] { swapped, no });
    var aside = Path.Combine(root, "TempCode proof case aside");
    got = Ask("files.rename", Args("path", aside, "name", "TEMPCODE PROOF CASE ASIDE", "op", Op(), "expectId", id), out no);
    Say("the very folder's change of capitals, held to its id, goes", no == null && Lists(root, "TEMPCODE PROOF CASE ASIDE"), got ?? no);

    // A file's change of capitals is held to its version too: a co-worker's save in between keeps the id and is refused.
    var f = Path.Combine(root, "TempCode proof case.txt");
    File.WriteAllText(f, "first");
    var fstat = Ask("files.stat", Args("path", f), out no) as Dictionary<string, object>;
    var fid = Field(fstat, "fileId") as string;
    var held = Convert.ToInt64(Field(fstat, "size")) + ":" + Convert.ToInt64(Field(fstat, "modified")) + ":";
    Ask("files.rename", Args("path", f, "name", "TEMPCODE PROOF CASE.txt", "op", Op()), out no);
    var fu = Path.Combine(root, "TEMPCODE PROOF CASE.txt");
    Thread.Sleep(50);
    File.AppendAllText(fu, " and saved by a co-worker");
    got = Ask("files.rename", Args("path", fu, "name", "TempCode proof case.txt", "op", Op(), "expectId", fid, "expect", held), out no);
    Say("a file's change of capitals back, saved since, is refused by the version on its handle, nothing renamed", got == null && no != null && no.EndsWith("is not the one the change moved, so nothing was done.") && Lists(root, "TEMPCODE PROOF CASE.txt") && !Lists(root, "TempCode proof case.txt"), no);
  }

  // sha256 hex, as TcOffice's `Hex` makes it.
  static string Sha(string s) {
    using (var sha = System.Security.Cryptography.SHA256.Create()) {
      var sb = new System.Text.StringBuilder(64);
      foreach (var b in sha.ComputeHash(new System.Text.UTF8Encoding(false).GetBytes(s))) sb.Append(b.ToString("x2"));
      return sb.ToString();
    }
  }
  // The journal's record file for an operation id, as TcOffice keeps one (`OpsDir`, `Hex`).
  static string OpsFile(string op) {
    var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"tc-office\ops");
    Directory.CreateDirectory(dir);
    return Path.Combine(dir, Sha(op) + ".json");
  }

  // The journal under a stopped helper and an unreadable record (Sol R8-S5): `running` is a live writer's word alone,
  // and a record that cannot be read is its own unresolved answer, never "no record".
  static void Journal(string root) {
    string no;
    // A record a stopped helper left, still marked running on disk: every change runs and ends under the journal's one
    // lock, so an outcome read never sees a live running record of this process; one it reads was left by a stop.
    var stopped = "proof-stopped-" + Guid.NewGuid().ToString("N");
    File.WriteAllText(OpsFile(stopped), Json.Serialize(new Dictionary<string, object> { { "op", stopped }, { "verb", "files.move" }, { "digest", "d" }, { "state", "running" }, { "at", DateTime.UtcNow.ToString("o") } }));
    var got = Ask("files.outcome", Args("op", stopped), out no);
    Say("a running record left by a stopped helper reads stopped, never running", no == null && Field(got, "state") as string == "stopped", got ?? (object)no);

    // A record that is there but cannot be read: unreadable, never unknown (which would let the change run again blind).
    var torn = "proof-torn-" + Guid.NewGuid().ToString("N");
    File.WriteAllText(OpsFile(torn), "{ not json");
    got = Ask("files.outcome", Args("op", torn), out no);
    Say("a record the journal cannot read reads unreadable, not unknown", no == null && Field(got, "state") as string == "unreadable", got ?? (object)no);

    // A change under that id is refused with the journal's own unresolved word, the record never written over, and
    // nothing made (Sol R9-S2).
    var dir = Path.Combine(root, "TempCode proof journal");
    got = Ask("files.mkdir", Args("dir", root, "name", "TempCode proof journal", "op", torn), out no);
    Say("a change under an unreadable record's id is refused unresolved, the record kept, nothing made", got == null && no != null && no.StartsWith("unresolved:") && no.Contains("cannot be read") && File.ReadAllText(OpsFile(torn)) == "{ not json" && !Directory.Exists(dir), (object)no);

    // The same change replayed against a record a stopped helper left (the digest its own): refused unresolved, the
    // change may have been made, and nothing is run again blind (Sol R9-S2).
    var replay = "proof-replay-" + Guid.NewGuid().ToString("N");
    var args = Args("dir", root, "name", "TempCode proof journal replay");
    var digest = Sha("files.mkdir" + "\n" + Json.Serialize(args));
    File.WriteAllText(OpsFile(replay), Json.Serialize(new Dictionary<string, object> { { "op", replay }, { "verb", "files.mkdir" }, { "digest", digest }, { "state", "running" }, { "at", DateTime.UtcNow.ToString("o") } }));
    var withOp = Args("dir", root, "name", "TempCode proof journal replay", "op", replay);
    got = Ask("files.mkdir", withOp, out no);
    Say("a replay against a stopped helper's record is refused unresolved, nothing made", got == null && no != null && no.StartsWith("unresolved:") && no.Contains("tc-office stopped before this change was known to be done") && !Directory.Exists(Path.Combine(root, "TempCode proof journal replay")), (object)no);
    File.Delete(OpsFile(replay));

    // A done record still answers done with its answer.
    var ok = Op();
    Ask("files.mkdir", Args("dir", root, "name", "TempCode proof journal done", "op", ok), out no);
    got = Ask("files.outcome", Args("op", ok), out no);
    Say("a done record answers done with its answer", no == null && Field(got, "state") as string == "done", got ?? (object)no);

    File.Delete(OpsFile(stopped));
    File.Delete(OpsFile(torn));
  }

  static void Renames(string root) {
    string no;
    // A folder with a file in it that another program holds open: tried again for about three seconds, then refused,
    // with that program named, by the folder's own name, nothing changed.
    var f = Path.Combine(root, "TempCode proof folder");
    Directory.CreateDirectory(f);
    var inside = Path.Combine(f, "TempCode proof open.txt");
    File.WriteAllText(inside, "open");
    var holder = Holder("powershell.exe", "-NoProfile -Command \"$f=[IO.File]::Open('" + inside + "','Open','Read','ReadWrite'); Start-Sleep 90\"");
    var renamed = Path.Combine(root, "TempCode proof renamed");
    var op = Op();
    var clock = Stopwatch.StartNew();
    var got = Ask("files.rename", Args("path", f, "name", "TempCode proof renamed", "op", op), out no);
    var took = clock.ElapsedMilliseconds;
    Say("a folder with a file held open inside is tried again, then refused naming the program, nothing changed",
      got == null && no != null && no.StartsWith("busy: Windows would not rename TempCode proof folder: ") && no.Contains("PowerShell") && no.EndsWith("Nothing changed.") && took >= 3000 && Directory.Exists(f) && !Directory.Exists(renamed),
      new object[] { no, took });
    Say("Explorer's own rename (the shell's file operation) is refused there too", !Directory.Exists(renamed), new object[] { ShellRename(f, "TempCode proof renamed"), Directory.Exists(renamed) });
    if (Directory.Exists(renamed)) Directory.Move(renamed, f);
    // The same operation id again answers the first refusal from the journal: a press asked again takes its own id.
    clock.Restart();
    Ask("files.rename", Args("path", f, "name", "TempCode proof renamed", "op", op), out no);
    Say("the same id answers the journal's refusal at once", no != null && clock.ElapsedMilliseconds < 1000, no);
    End(holder);
    got = Ask("files.rename", Args("path", f, "name", "TempCode proof renamed", "op", Op()), out no);
    Say("let go, the folder renames under a new id", no == null && Directory.Exists(renamed) && !Directory.Exists(f), got ?? no);

    // A folder that a program's working directory lies in.
    var g = Path.Combine(root, "TempCode proof cwd");
    var sub = Path.Combine(g, "inside");
    Directory.CreateDirectory(sub);
    holder = Holder("cmd.exe", "/c \"cd /d \"" + sub + "\" && ping -n 90 127.0.0.1 > nul\"");
    got = Ask("files.rename", Args("path", g, "name", "TempCode proof cwd 2", "op", Op()), out no);
    Say("a folder a program works in is refused, nothing changed", got == null && no != null && no.StartsWith("busy: Windows would not rename TempCode proof cwd: ") && Directory.Exists(g), no);
    End(holder);

    // A read-only folder: Windows renames it all the same.
    var h = Path.Combine(root, "TempCode proof read-only");
    Directory.CreateDirectory(h);
    File.SetAttributes(h, File.GetAttributes(h) | FileAttributes.ReadOnly);
    got = Ask("files.rename", Args("path", h, "name", "TempCode proof read-only 2", "op", Op()), out no);
    Say("a read-only folder renames", no == null && Directory.Exists(h + " 2"), got ?? no);

    // A folder this account may not delete or rename (no Delete on it, no delete-child on the folder it is in, as a
    // library that lets him read but not change gives): said so, nothing changed.
    var j = Path.Combine(root, "TempCode proof denied");
    Directory.CreateDirectory(j);
    var me = WindowsIdentity.GetCurrent().User;
    var deny = new FileSystemAccessRule(me, FileSystemRights.Delete, AccessControlType.Deny);
    var denyChild = new FileSystemAccessRule(me, FileSystemRights.DeleteSubdirectoriesAndFiles, AccessControlType.Deny);
    var acl = Directory.GetAccessControl(j);
    acl.AddAccessRule(deny);
    Directory.SetAccessControl(j, acl);
    var top = Directory.GetAccessControl(root);
    top.AddAccessRule(denyChild);
    Directory.SetAccessControl(root, top);
    try {
      got = Ask("files.rename", Args("path", j, "name", "TempCode proof denied 2", "op", Op()), out no);
      Say("a folder this account may not change is refused saying so, nothing changed", got == null && no != null && no.Contains("this account may not change it") && Directory.Exists(j) && !Directory.Exists(j + " 2"), no);
    } finally {
      top = Directory.GetAccessControl(root);
      top.RemoveAccessRule(denyChild);
      Directory.SetAccessControl(root, top);
      acl = Directory.GetAccessControl(j);
      acl.RemoveAccessRule(deny);
      Directory.SetAccessControl(j, acl);
    }
  }
}

}
