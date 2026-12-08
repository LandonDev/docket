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
      Renames(root);
      Carries(root);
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
