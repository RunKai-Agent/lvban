param([string]$OutputPath='D:\agent\lvban\qa\workbuddy-current.png')
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class LvbanWorkBuddyWindow {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT {public int Left,Top,Right,Bottom;}
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string className,string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd,out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd,IntPtr hdc,uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd,int command);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd,uint msg,IntPtr wp,IntPtr lp);
}
'@
[LvbanWorkBuddyWindow]::SetProcessDPIAware() | Out-Null
$handle=[LvbanWorkBuddyWindow]::FindWindow('Chrome_WidgetWin_1','WorkBuddy')
if($handle -eq [IntPtr]::Zero){throw '未找到WorkBuddy主窗口'}
[LvbanWorkBuddyWindow]::SetForegroundWindow($handle) | Out-Null
[LvbanWorkBuddyWindow]::SendMessage($handle,0x003D,[IntPtr]::Zero,[IntPtr](-4)) | Out-Null
$rect=[LvbanWorkBuddyWindow+RECT]::new()
[LvbanWorkBuddyWindow]::GetWindowRect($handle,[ref]$rect) | Out-Null
$image=[System.Drawing.Bitmap]::new($rect.Right-$rect.Left,$rect.Bottom-$rect.Top)
$graphics=[System.Drawing.Graphics]::FromImage($image)
try { $hdc=$graphics.GetHdc();try {$printed=[LvbanWorkBuddyWindow]::PrintWindow($handle,$hdc,2)}finally{$graphics.ReleaseHdc($hdc)};$image.Save($OutputPath,[System.Drawing.Imaging.ImageFormat]::Png);[pscustomobject]@{Left=$rect.Left;Top=$rect.Top;Width=$image.Width;Height=$image.Height;Printed=$printed;Output=$OutputPath}|ConvertTo-Json } finally {$graphics.Dispose();$image.Dispose()}
