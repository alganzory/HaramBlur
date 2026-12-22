using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Layer:Form {
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h,uint mode);
    protected override bool ShowWithoutActivation {get{return true;}}
    protected override CreateParams CreateParams {
        get {var p=base.CreateParams;p.ExStyle|=0x80800A0;return p;}
    }
    public Layer(Rectangle b){
        FormBorderStyle=FormBorderStyle.None;
        ShowInTaskbar=false; TopMost=true; StartPosition=FormStartPosition.Manual;
        Bounds=b;BackColor=TransparencyKey=Color.Fuchsia;DoubleBuffered=true;
        if(!SetWindowDisplayAffinity(Handle,17))throw new Exception("Display affinity");
    }
    public void Render(Bitmap frame,double[][] boxes,int strength,bool solid=false,bool gray=false){
        if(boxes.Length==0){Hide();return;}
        var next=new Bitmap(Width,Height);
        using(var g=Graphics.FromImage(next)){
            g.Clear(BackColor);
            g.InterpolationMode=InterpolationMode.HighQualityBilinear;
            g.PixelOffsetMode=PixelOffsetMode.Half;
            foreach(var b in boxes){
                var r=Rectangle.Intersect(ClientRectangle,new Rectangle((int)(b[0]*Width),(int)(b[1]*Height),(int)(b[2]*Width),(int)(b[3]*Height)));
                if(r.Width<1||r.Height<1)continue;
                if(solid){g.FillRectangle(Brushes.Black,r);continue;}
                int scale=Math.Max(strength,Math.Min(r.Width,r.Height)*strength/120);
                using(var small=new Bitmap(Math.Max(1,r.Width/scale),Math.Max(1,r.Height/scale))){
                    using(var s=Graphics.FromImage(small)){
                        s.InterpolationMode=InterpolationMode.HighQualityBilinear;
                        s.DrawImage(frame,new Rectangle(Point.Empty,small.Size),r,GraphicsUnit.Pixel);
                    }
                    using(var a=new ImageAttributes()){
                        if(gray)a.SetColorMatrix(new ColorMatrix(new float[][]{
                            new float[]{.299f,.299f,.299f,0,0},new float[]{.587f,.587f,.587f,0,0},
                            new float[]{.114f,.114f,.114f,0,0},new float[]{0,0,0,1,0},new float[]{0,0,0,0,1}
                        }));
                        a.SetWrapMode(WrapMode.TileFlipXY);
                        g.DrawImage(small,r,0,0,small.Width,small.Height,GraphicsUnit.Pixel,a);
                    }
                }
            }
        }
        var old=BackgroundImage;BackgroundImage=next;if(old!=null)old.Dispose();
        if(!Visible)Show();Update();
    }
    protected override void Dispose(bool disposing){if(disposing&&BackgroundImage!=null)BackgroundImage.Dispose();base.Dispose(disposing);}
}
class Result { public bool solid {get;set;} public bool gray {get;set;} public int id {get;set;} public int strength {get;set;} public double[][] boxes {get;set;} }
class Blur:Form {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h,int id,uint mod,uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h,int id);
    readonly WebView2 web=new WebView2();
    readonly Timer timer=new Timer{Interval=110};
    readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=16000000};
    readonly string root=Application.StartupPath;
    readonly bool test=Array.IndexOf(Environment.GetCommandLineArgs(),"--test")>=0;
    readonly bool autoStart=Array.IndexOf(Environment.GetCommandLineArgs(),"--startup")>=0;
    const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunValue="HaramBlurDesktop";
    static string StartupCommand {get{return "\""+Application.ExecutablePath+"\" --startup";}}
    static bool IsStartupEnabled(){
        using(var key=Microsoft.Win32.Registry.CurrentUser.OpenSubKey(RunKey)){
            return key!=null && String.Equals(key.GetValue(RunValue) as string,StartupCommand,StringComparison.OrdinalIgnoreCase);
        }
    }
    static void SetStartupEnabled(bool enabled){
        using(var key=Microsoft.Win32.Registry.CurrentUser.CreateSubKey(RunKey)){
            if(enabled)key.SetValue(RunValue,StartupCommand);
            else if(IsStartupEnabled())key.DeleteValue(RunValue,false);
        }
    }
    Layer[] layers;
    Form sample;
    int passes;
    DateTime testStart;
    Bitmap frame;
    int index,serial;
    bool running,busy,hotkey;
    DateTime started;
    NotifyIcon tray;
    [STAThread] static void Main(){
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.EnableVisualStyles();
        Application.Run(new Blur());
    }
    public Blur(){
        Text="Blur"; Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=FormBorderStyle.FixedSingle; MaximizeBox=false;
        BackColor=Color.FromArgb(16,25,31);
        web.Dock=DockStyle.Fill;Controls.Add(web);
        if(autoStart)WindowState=FormWindowState.Minimized;
        Shown+=Init;
        Deactivate+=delegate{if(!test)TopMost=false;};
        Activated+=delegate{if(running&&!test)TopMost=true;};
        timer.Tick+=delegate{
            if(busy){if((DateTime.UtcNow-started).TotalSeconds>20)Fail("Timeout");return;}
            if(running)CaptureFrame();
        };
        FormClosed+=delegate{Stop();UnregisterHotKey(Handle,1);if(tray!=null)tray.Dispose();};
        Resize+=delegate{if(tray!=null&&WindowState==FormWindowState.Minimized)Hide();};
    }
    void Restore(){TopMost=running;Show();WindowState=FormWindowState.Normal;Activate();}
    protected override void WndProc(ref Message m){
        if(m.Msg==0x312&&web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsString("toggle");
        base.WndProc(ref m);
    }
    async void Init(object sender,EventArgs e){
        try{
            using(var g=CreateGraphics())ClientSize=new Size((int)(464*g.DpiX/96),(int)(680*g.DpiY/96));
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"HaramBlurDesktop"),new CoreWebView2EnvironmentOptions("--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"));
            await web.EnsureCoreWebView2Async(env);
            var core=web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.SetVirtualHostNameToFolderMapping("blur.local",Path.Combine(root,"web"),CoreWebView2HostResourceAccessKind.DenyCors);
            core.NavigationStarting+=(s,a)=>{a.Cancel=a.Uri!="https://blur.local/index.html";};
            core.ProcessFailed+=(s,a)=>{Stop();Restore();};
            core.WebMessageReceived+=(s,a)=>MessageFromPage(a.TryGetWebMessageAsString());
            if(!test){
                hotkey=RegisterHotKey(Handle,1,0x4003,0x42);
                tray=new NotifyIcon{Icon=Icon,Text="Blur",Visible=true};
                tray.DoubleClick+=delegate{Restore();};
                var menu=new ContextMenuStrip();
                menu.Items.Add("فتح",null,delegate{Restore();});
                menu.Items.Add("تشغيل أو إيقاف",null,delegate{core.PostWebMessageAsString("toggle");});
                menu.Items.Add("خروج",null,delegate{Close();});
                tray.ContextMenuStrip=menu;
                if(autoStart)Hide();
            }
            core.Navigate("https://blur.local/index.html");
        }catch(Exception ex){Fail(ex.Message);}
    }
    void Stop(){
        running=busy=false;TopMost=false;timer.Stop();serial++;
        if(sample!=null){sample.Dispose();sample=null;}
        if(frame!=null){frame.Dispose();frame=null;}
        if(layers!=null){foreach(var l in layers)if(l!=null)l.Dispose();layers=null;}
    }
    void Finish(string info){File.WriteAllText(Path.Combine(root,@"..\test.log"),info);BeginInvoke(new Action(Close));}
    void Fail(string msg){
        Stop();
        if(test){Finish("FAIL "+msg);return;}
        Restore();
        if(web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsString("failed");
        MessageBox.Show(this,msg,"Blur");
    }
    void MessageFromPage(string msg){
        try{
            if(msg=="lang:en"||msg=="lang:ar"){
                bool english=msg=="lang:en";
                if(tray!=null){
                    var menu=tray.ContextMenuStrip;
                    menu.RightToLeft=english?RightToLeft.No:RightToLeft.Yes;
                    menu.Items[0].Text=english?"Open":"فتح";
                    menu.Items[1].Text=english?"Start / Stop":"تشغيل أو إيقاف";
                    menu.Items[2].Text=english?"Exit":"خروج";
                }
                return;
            }
            if(msg.StartsWith("error ")){Fail(msg);return;}
            if(msg=="show-settings"){Restore();return;}
            if(msg=="startup:on"||msg=="startup:off"){
                try{SetStartupEnabled(msg=="startup:on");}
                catch(Exception ex){MessageBox.Show(this,ex.Message,"Blur");}
                web.CoreWebView2.PostWebMessageAsString(IsStartupEnabled()?"startup:on":"startup:off");
                return;
            }
            if(msg=="ready"){
                web.CoreWebView2.PostWebMessageAsString(IsStartupEnabled()?"startup:on":"startup:off");
                if(autoStart&&!test)web.CoreWebView2.PostWebMessageAsString("autostart");
                if(test)msg="start";
                else{if(!hotkey)web.CoreWebView2.PostWebMessageAsString("nokey");return;}
            }
            if(msg=="stop"){Stop();return;}
            if(msg=="start"||msg=="guard"){
                Stop();index=0;
                var screens=Screen.AllScreens;
                layers=new Layer[screens.Length];
                for(int i=0;i<layers.Length;i++)layers[i]=new Layer(screens[i].Bounds);
                if(test){
                    testStart=DateTime.UtcNow;
                    sample=new Form{FormBorderStyle=FormBorderStyle.None,StartPosition=FormStartPosition.Manual,
                        Bounds=layers[0].Bounds,TopMost=true,BackgroundImageLayout=ImageLayout.Stretch,
                        BackgroundImage=Image.FromFile(Path.Combine(root,@"..\..\demos\demo1.png"))};
                    sample.Show();sample.Update();
                }
                if(msg=="guard"||test){
                    foreach(var layer in layers)layer.Render(null,new[]{new double[]{0,0,1,1}},1,true);
                }
                running=true;timer.Start();return;
            }
            var res=json.Deserialize<Result>(msg);
            if(!running||serial!=res.id)return;
            if(test){
                if(res.boxes.Length==0){Fail("No faces on pass "+passes);return;}
                layers[0].Render(frame,res.boxes,20,passes==1,passes==0);
                if(passes==1){
                    var center=res.boxes[0];
                    int x=(int)((center[0]+center[2]/2)*frame.Width),y=(int)((center[1]+center[3]/2)*frame.Height);
                    if(((Bitmap)layers[0].BackgroundImage).GetPixel(x,y).ToArgb()!=Color.Black.ToArgb())throw new Exception("Solid fill failed");
                }
                if(++passes==3){
                    Finish("PASS desktop capture and overlay, frames = 3, faces = "+res.boxes.Length+", ms = "+(DateTime.UtcNow-testStart).TotalMilliseconds);return;
                }
                frame.Dispose();frame=null;busy=false;return;
            }
            layers[index].Render(frame,res.boxes,res.strength,res.solid,res.gray);
            if(res.boxes.Length>0 && Visible && ContainsFocus && !TopMost)TopMost=true;
            frame.Dispose();frame=null;
            index=(index+1)%layers.Length;busy=false;
        }catch(Exception ex){Fail(ex.ToString());}
    }
    void CaptureFrame(){
        try{
            started=DateTime.UtcNow;busy=true;
            var b=layers[index].Bounds;
            frame=new Bitmap(b.Width,b.Height,PixelFormat.Format24bppRgb);
            using(var g=Graphics.FromImage(frame)){
                g.CopyFromScreen(b.Location,Point.Empty,b.Size);
            }
            double ratio=Math.Min(1,1280.0/Math.Max(b.Width,b.Height));
            using(var scaled=new Bitmap(frame,(int)(b.Width*ratio),(int)(b.Height*ratio)))
            using(var stream=new MemoryStream()){
                scaled.Save(stream,ImageFormat.Jpeg);
                web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new{id=++serial,index=index,image=Convert.ToBase64String(stream.ToArray()),test=test}));
            }
        }catch(Exception ex){Fail(ex.Message);}
    }
}


