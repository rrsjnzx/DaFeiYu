import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

// Read the input desktop name only. Does not switch desktops or send input.
const desktopProbe=`Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CompanionDesktop {
 [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
 [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool GetUserObjectInformation(IntPtr obj,int index,StringBuilder value,int length,out int needed);
 [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desktop);
 public static string Name(){var h=OpenInputDesktop(0,false,1);if(h==IntPtr.Zero)return "locked";try{int n;var s=new StringBuilder(256);return GetUserObjectInformation(h,2,s,512,out n)?s.ToString():"locked";}finally{CloseDesktop(h);}}
}
'@
[CompanionDesktop]::Name()`;
export class SessionAvailability {
  locked=process.platform==='win32';lastError:string|null=null;#last=0;#busy=false;
  async poll(now=Date.now()){
    if(process.platform!=='win32'){this.locked=false;return;}
    if(this.#busy||now-this.#last<15000)return;this.#busy=true;this.#last=now;
    try{const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',desktopProbe],{windowsHide:true,timeout:8000,maxBuffer:4096});
      this.locked=result.stdout.trim()!=='Default';this.lastError=null;
    }catch{this.locked=true;this.lastError='memory_desktop_state_unknown';}finally{this.#busy=false;}
  }
}
