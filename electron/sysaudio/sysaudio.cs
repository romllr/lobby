// Som do computador SEM o som do Lobby (como o Discord faz ao transmitir a tela).
// Usa a captura por processo do Windows 10 2004+/11 ("process loopback"): pega tudo que toca no PC,
// menos o processo indicado e os filhos dele (o Lobby inteiro: vozes da call, KittyBot, sons do app).
// Uso: sysaudio.exe <pid do Lobby> [janela]
// Com a janela (numero HWND): pega SO o som do programa dono daquela janela (e os filhos dele), como o Discord
// faz ao transmitir uma janela. Assim call do Discord, musica e avisos de outros programas nao entram.
// Saida: PCM 16 bits, 48 kHz, estereo, no stdout (o Lobby le e manda na transmissao).
// Compilar: %WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /optimize /target:exe /platform:x64 /out:sysaudio.exe sysaudio.cs
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

static class SysAudio {
  const int AUDCLNT_SHAREMODE_SHARED = 0;
  const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
  const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
  const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
  const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
  const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
  const ushort VT_BLOB = 65;
  static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
  static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");

  [StructLayout(LayoutKind.Sequential)]
  struct WAVEFORMATEX { public ushort wFormatTag, nChannels; public uint nSamplesPerSec, nAvgBytesPerSec; public ushort nBlockAlign, wBitsPerSample, cbSize; }

  [StructLayout(LayoutKind.Sequential)]
  struct ACTIVATION_PARAMS { public int ActivationType; public uint TargetProcessId; public int ProcessLoopbackMode; }

  [StructLayout(LayoutKind.Sequential)]
  struct PROPVARIANT_BLOB { public ushort vt, r1, r2, r3; public uint cbSize; public IntPtr pBlobData; }

  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioClient {
    [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, ref WAVEFORMATEX format, IntPtr audioSessionGuid);
    [PreserveSig] int GetBufferSize(out uint frames);
    [PreserveSig] int GetStreamLatency(out long latency);
    [PreserveSig] int GetCurrentPadding(out uint padding);
    [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, IntPtr closest);
    [PreserveSig] int GetMixFormat(out IntPtr format);
    [PreserveSig] int GetDevicePeriod(out long def, out long min);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr handle);
    [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  }

  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioCaptureClient {
    [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
    [PreserveSig] int ReleaseBuffer(uint frames);
    [PreserveSig] int GetNextPacketSize(out uint frames);
  }

  [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IActivateAudioInterfaceAsyncOperation {
    [PreserveSig] int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
  }

  [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IActivateAudioInterfaceCompletionHandler {
    [PreserveSig] int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op);
  }

  // o Windows exige que quem recebe a resposta seja "agil" (pode ser chamado de qualquer thread)
  [ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAgileObject { }

  [ClassInterface(ClassInterfaceType.None), ComVisible(true)]
  class Handler : IActivateAudioInterfaceCompletionHandler, IAgileObject {
    public readonly ManualResetEvent Done = new ManualResetEvent(false);
    public IAudioClient Client;
    public int Hr;
    public int ActivateCompleted(IActivateAudioInterfaceAsyncOperation op) {
      int hr; object iface;
      op.GetActivateResult(out hr, out iface);
      Hr = hr;
      if (hr >= 0) Client = (IAudioClient)iface;
      Done.Set();
      return 0;
    }
  }

  [DllImport("Mmdevapi.dll", ExactSpelling = true)]
  static extern int ActivateAudioInterfaceAsync([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid riid, IntPtr activationParams,
    IActivateAudioInterfaceCompletionHandler handler, out IActivateAudioInterfaceAsyncOperation op);

  [DllImport("kernel32.dll")] static extern IntPtr CreateEvent(IntPtr attrs, bool manualReset, bool initial, string name);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

  static int Fail(string msg, int code) { Console.Error.WriteLine("ERRO " + msg); return code; }

  [MTAThread]
  static int Main(string[] args) {
    uint pid;
    if (args.Length < 1 || !uint.TryParse(args[0], out pid)) return Fail("uso: sysaudio.exe <pid>", 2);

    // "tudo menos esse processo e os filhos dele" (modo 1) ou "so esse processo e os filhos dele" (modo 0)
    int mode = 1;
    long hwnd;
    if (args.Length >= 2 && long.TryParse(args[1], out hwnd) && hwnd != 0) {
      uint wpid;
      GetWindowThreadProcessId(new IntPtr(hwnd), out wpid);
      string name = "";
      try { name = System.Diagnostics.Process.GetProcessById((int)wpid).ProcessName.ToLowerInvariant(); } catch { }
      // janelas de apps da loja pertencem a um processo "moldura" que nao toca som: ai vale o modo de sempre
      if (wpid != 0 && wpid != pid && name != "" && name != "applicationframehost" && name != "explorer") { pid = wpid; mode = 0; }
    }
    ACTIVATION_PARAMS ap = new ACTIVATION_PARAMS { ActivationType = 1, TargetProcessId = pid, ProcessLoopbackMode = mode };
    IntPtr pParams = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(ACTIVATION_PARAMS)));
    Marshal.StructureToPtr(ap, pParams, false);
    PROPVARIANT_BLOB pv = new PROPVARIANT_BLOB { vt = VT_BLOB, cbSize = (uint)Marshal.SizeOf(typeof(ACTIVATION_PARAMS)), pBlobData = pParams };
    IntPtr pPv = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(PROPVARIANT_BLOB)));
    Marshal.StructureToPtr(pv, pPv, false);

    Handler h = new Handler();
    Guid iid = IID_IAudioClient;
    IActivateAudioInterfaceAsyncOperation op;
    int hr = ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref iid, pPv, h, out op);
    if (hr < 0) return Fail("ativar 0x" + hr.ToString("X8") + " (Windows antigo?)", 3);
    if (!h.Done.WaitOne(5000)) return Fail("ativar: sem resposta", 4);
    if (h.Hr < 0 || h.Client == null) return Fail("ativar 0x" + h.Hr.ToString("X8"), 5);

    WAVEFORMATEX fmt = new WAVEFORMATEX { wFormatTag = 1, nChannels = 2, nSamplesPerSec = 48000, wBitsPerSample = 16, nBlockAlign = 4, nAvgBytesPerSec = 48000 * 4, cbSize = 0 };
    IAudioClient client = h.Client;
    hr = client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
      200000, 0, ref fmt, IntPtr.Zero);
    if (hr < 0) return Fail("iniciar 0x" + hr.ToString("X8"), 6);
    IntPtr ev = CreateEvent(IntPtr.Zero, false, false, null);
    client.SetEventHandle(ev);
    Guid iidCap = IID_IAudioCaptureClient;
    object capObj;
    hr = client.GetService(ref iidCap, out capObj);
    if (hr < 0) return Fail("captura 0x" + hr.ToString("X8"), 7);
    IAudioCaptureClient cap = (IAudioCaptureClient)capObj;
    hr = client.Start();
    if (hr < 0) return Fail("start 0x" + hr.ToString("X8"), 8);
    Console.Error.WriteLine(mode == 0 ? "OK janela" : "OK tudo");

    Stream stdout = Console.OpenStandardOutput();
    byte[] buf = new byte[48000 * 4];
    try {
      while (true) {
        WaitForSingleObject(ev, 100);
        uint next;
        while (cap.GetNextPacketSize(out next) >= 0 && next > 0) {
          IntPtr data; uint frames, flags; ulong dp, qp;
          if (cap.GetBuffer(out data, out frames, out flags, out dp, out qp) < 0) break;
          int bytes = (int)frames * 4;
          if (bytes > buf.Length) buf = new byte[bytes];
          if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0) Array.Clear(buf, 0, bytes);
          else Marshal.Copy(data, buf, 0, bytes);
          cap.ReleaseBuffer(frames);
          stdout.Write(buf, 0, bytes);
        }
        stdout.Flush();
      }
    } catch (IOException) {
      // o Lobby fechou o cano: acabou a transmissao
    }
    client.Stop();
    return 0;
  }
}
