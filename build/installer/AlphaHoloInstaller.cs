using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using WinForms = System.Windows.Forms;

namespace AlphaGenesisInstaller
{
    public static class Program
    {
        private const string FooterMagic = "ALPHASFX";
        private const int FooterSize = 24; // 8 magic + 8 offset + 8 length

        internal sealed class InvocationPlan
        {
            public string Mode { get; set; }
            public bool HasSilentFlag { get; set; }
            public bool IsUpdateMode { get; set; }
            public bool IsPreview { get; set; }
            public bool HasForceRun { get; set; }
            public bool HasNoLaunchFlag { get; set; }
            public string InstallDir { get; set; }
        }

        private sealed class PayloadInfo
        {
            public string SelfPath { get; set; }
            public long Offset { get; set; }
            public long Length { get; set; }
        }

        [STAThread]
        public static int Main(string[] args)
        {
            InvocationPlan plan = ResolveInvocationPlan(args, Environment.CommandLine);
            if (string.Equals(plan.Mode, "silent_passthrough", StringComparison.Ordinal))
            {
                return RunSilentPassthrough();
            }

            Application app = new Application();
            HoloInstallerWindow window = new HoloInstallerWindow(
                plan.IsPreview,
                plan.IsUpdateMode,
                plan.InstallDir,
                plan.HasForceRun,
                plan.HasNoLaunchFlag
            );
            app.MainWindow = window;
            return app.Run(window);
        }

        internal static string GetDefaultInstallDir()
        {
            return System.IO.Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "Alpha"
            );
        }

        internal static string DetectExistingInstallDir()
        {
            string localDefault = GetDefaultInstallDir();
            try
            {
                if (File.Exists(System.IO.Path.Combine(localDefault, "Alpha.exe")))
                {
                    return localDefault;
                }
                string programFilesAlpha = System.IO.Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    "Alpha"
                );
                if (File.Exists(System.IO.Path.Combine(programFilesAlpha, "Alpha.exe")))
                {
                    return programFilesAlpha;
                }
            }
            catch
            {
            }
            return localDefault;
        }

        internal static string ExtractInstallDirFromArgs(string[] args, string rawCommandLine)
        {
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    string token = args[i] ?? string.Empty;
                    if (!token.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    string firstPart = token.Substring(3).Trim().Trim('"');
                    List<string> collected = new List<string>();
                    if (!string.IsNullOrEmpty(firstPart))
                    {
                        collected.Add(firstPart);
                    }

                    // Soporta invocación legacy NSIS sin comillas cuando la ruta contiene espacios
                    for (int j = i + 1; j < args.Length; j++)
                    {
                        string next = args[j] ?? string.Empty;
                        if (string.IsNullOrEmpty(next)) continue;
                        if (next.StartsWith("--", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(next, "/S", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(next, "/updated", StringComparison.OrdinalIgnoreCase))
                        {
                            break;
                        }
                        collected.Add(next.Trim('"'));
                    }

                    string candidate = string.Join(" ", collected.ToArray()).Trim().Trim('"');
                    if (!string.IsNullOrEmpty(candidate))
                    {
                        return candidate;
                    }
                }
            }

            if (!string.IsNullOrEmpty(rawCommandLine))
            {
                int idx = rawCommandLine.IndexOf("/D=", StringComparison.OrdinalIgnoreCase);
                if (idx >= 0)
                {
                    string tail = rawCommandLine.Substring(idx + 3).Trim().Trim('"');
                    int nextFlagIdx = tail.IndexOf(" --", StringComparison.OrdinalIgnoreCase);
                    if (nextFlagIdx >= 0)
                    {
                        tail = tail.Substring(0, nextFlagIdx).Trim().Trim('"');
                    }
                    if (!string.IsNullOrEmpty(tail))
                    {
                        return tail;
                    }
                }
            }

            return string.Empty;
        }

        internal static InvocationPlan ResolveInvocationPlan(string[] args, string rawCommandLine)
        {
            bool hasSilentFlag = false;
            bool hasUpdatedFlag = false;
            bool isPreviewFlag = false;
            bool hasForceRun = false;
            bool hasNoLaunch = false;

            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    string a = args[i] ?? string.Empty;
                    if (string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase))
                    {
                        hasSilentFlag = true;
                    }
                    else if (string.Equals(a, "--updated", StringComparison.OrdinalIgnoreCase) ||
                             string.Equals(a, "--update", StringComparison.OrdinalIgnoreCase) ||
                             string.Equals(a, "/updated", StringComparison.OrdinalIgnoreCase))
                    {
                        hasUpdatedFlag = true;
                    }
                    else if (string.Equals(a, "--preview", StringComparison.OrdinalIgnoreCase))
                    {
                        isPreviewFlag = true;
                    }
                    else if (string.Equals(a, "--force-run", StringComparison.OrdinalIgnoreCase))
                    {
                        hasForceRun = true;
                    }
                    else if (string.Equals(a, "--no-launch", StringComparison.OrdinalIgnoreCase))
                    {
                        hasNoLaunch = true;
                    }
                }
            }

            InvocationPlan plan = new InvocationPlan();
            plan.HasSilentFlag = hasSilentFlag;
            plan.IsUpdateMode = hasUpdatedFlag && (!hasSilentFlag || isPreviewFlag);
            plan.IsPreview = isPreviewFlag;
            plan.HasForceRun = hasForceRun;
            plan.HasNoLaunchFlag = hasNoLaunch;
            plan.Mode = (hasSilentFlag && !isPreviewFlag)
                ? "silent_passthrough"
                : (plan.IsUpdateMode ? "holo_update" : "holo_install");

            string dirOverride = ExtractInstallDirFromArgs(args, rawCommandLine);
            plan.InstallDir = !string.IsNullOrEmpty(dirOverride)
                ? dirOverride
                : DetectExistingInstallDir();

            return plan;
        }

        internal static string GetAppVersion()
        {
            try
            {
                object[] attrs = Assembly.GetExecutingAssembly()
                    .GetCustomAttributes(typeof(AssemblyInformationalVersionAttribute), false);
                if (attrs != null && attrs.Length > 0)
                {
                    AssemblyInformationalVersionAttribute info = attrs[0] as AssemblyInformationalVersionAttribute;
                    if (info != null && !string.IsNullOrWhiteSpace(info.InformationalVersion))
                    {
                        return info.InformationalVersion.Trim();
                    }
                }
            }
            catch
            {
            }
            return "0.1.2";
        }

        private static PayloadInfo ReadSelfPayloadInfo()
        {
            try
            {
                string exePath = Process.GetCurrentProcess().MainModule.FileName;
                using (FileStream fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    if (fs.Length < FooterSize) return null;
                    fs.Seek(-FooterSize, SeekOrigin.End);
                    byte[] footer = new byte[FooterSize];
                    int read = fs.Read(footer, 0, FooterSize);
                    if (read != FooterSize) return null;

                    string magic = Encoding.ASCII.GetString(footer, 0, 8);
                    if (!string.Equals(magic, FooterMagic, StringComparison.Ordinal))
                    {
                        return null;
                    }

                    long offset = BitConverter.ToInt64(footer, 8);
                    long length = BitConverter.ToInt64(footer, 16);
                    if (offset <= 0 || length <= 0 || offset + length + FooterSize > fs.Length)
                    {
                        return null;
                    }

                    PayloadInfo info = new PayloadInfo();
                    info.SelfPath = exePath;
                    info.Offset = offset;
                    info.Length = length;
                    return info;
                }
            }
            catch
            {
                return null;
            }
        }

        internal static bool HasEmbeddedPayload()
        {
            return ReadSelfPayloadInfo() != null;
        }

        internal static string ExtractPayload(Action<double> onProgress)
        {
            PayloadInfo info = ReadSelfPayloadInfo();
            if (info == null)
            {
                throw new InvalidOperationException("No se encontró el paquete de instalación embebido en el ejecutable.");
            }

            string tempExe = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(),
                "AlphaSetup_payload_" + Guid.NewGuid().ToString("N") + ".exe"
            );

            byte[] buffer = new byte[1024 * 1024];
            long remaining = info.Length;
            long copied = 0;

            using (FileStream src = new FileStream(info.SelfPath, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream dst = new FileStream(tempExe, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                src.Seek(info.Offset, SeekOrigin.Begin);
                while (remaining > 0)
                {
                    int toRead = (int)Math.Min(buffer.Length, remaining);
                    int n = src.Read(buffer, 0, toRead);
                    if (n <= 0) break;
                    dst.Write(buffer, 0, n);
                    remaining -= n;
                    copied += n;
                    if (onProgress != null && info.Length > 0)
                    {
                        onProgress((double)copied / (double)info.Length);
                    }
                }
            }

            return tempExe;
        }

        private static int RunSilentPassthrough()
        {
            string tempExe = null;
            try
            {
                PayloadInfo info = ReadSelfPayloadInfo();
                if (info == null) return 1;

                tempExe = ExtractPayload(null);

                string rawCmd = Environment.CommandLine ?? string.Empty;
                string tailArgs = ExtractRawTailArguments(rawCmd);

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = tempExe;
                psi.Arguments = tailArgs;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;

                using (Process proc = Process.Start(psi))
                {
                    if (proc == null) return 1;
                    proc.WaitForExit();
                    return proc.ExitCode;
                }
            }
            catch
            {
                return 1;
            }
            finally
            {
                TryDeleteFile(tempExe);
            }
        }

        private static string ExtractRawTailArguments(string commandLine)
        {
            if (string.IsNullOrWhiteSpace(commandLine)) return string.Empty;
            string trimmed = commandLine.TrimStart();
            if (trimmed.StartsWith("\"", StringComparison.Ordinal))
            {
                int closingQuote = trimmed.IndexOf('"', 1);
                if (closingQuote >= 0 && closingQuote + 1 < trimmed.Length)
                {
                    return trimmed.Substring(closingQuote + 1).TrimStart();
                }
                return string.Empty;
            }

            int firstSpace = trimmed.IndexOf(' ');
            if (firstSpace >= 0 && firstSpace + 1 < trimmed.Length)
            {
                return trimmed.Substring(firstSpace + 1).TrimStart();
            }
            return string.Empty;
        }

        internal static void TryDeleteFile(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch
            {
            }
        }
    }

    public sealed class HoloInstallerWindow : Window
    {
        private readonly bool _isPreview;
        private readonly bool _isUpdateMode;
        private readonly bool _hadDesktopShortcutBefore;
        private readonly bool _autoLaunchAfter;
        private readonly string _appVersion;
        private string _installDir;
        private bool _isInstalling;
        private bool _installFinished;

        private Border _cardBorder;
        private DropShadowEffect _cardShadow;
        private DropShadowEffect _barGlow;
        private RotateTransform _outerRingRotate;
        private RotateTransform _innerRingRotate;
        private TextBlock _txtDestDisplay;
        private Border _destPillBorder;
        private Border _progressFill;
        private double _progressTrackWidth = 438.0;
        private TextBlock _txtStatus;
        private CheckBox _chkDesktopShortcut;
        private CheckBox _chkLaunchAfter;
        private CheckBox _chkAcceptLegal;
        private Border _legalBoxBorder;
        private Button _btnInstall;
        private Button _btnCancel;
        private Button _btnCloseTop;
        private TextBlock _btnInstallLabel;
        private Grid _legalModalOverlay;
        private TextBlock _linkChangeDir;
        private TextBlock _linkChangeDot;

        public HoloInstallerWindow(bool isPreview)
            : this(isPreview, false, null, false, false)
        {
        }

        public HoloInstallerWindow(
            bool isPreview,
            bool isUpdateMode,
            string installDirOverride,
            bool forceRun,
            bool noLaunch
        )
        {
            _isPreview = isPreview;
            _isUpdateMode = isUpdateMode;
            _appVersion = Program.GetAppVersion();
            _installDir = !string.IsNullOrWhiteSpace(installDirOverride)
                ? installDirOverride
                : Program.DetectExistingInstallDir();
            _hadDesktopShortcutBefore = DesktopShortcutExists();
            _autoLaunchAfter = !noLaunch;

            Title = _isUpdateMode ? "Actualizador de Alpha Genesis" : "Instalador de Alpha Genesis";
            Width = 626;
            Height = 644;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.NoResize;
            ShowInTaskbar = true;

            BuildUi();
            StartHudAnimations();

            if (_isUpdateMode)
            {
                ContentRendered += OnUpdateModeContentRendered;
            }
        }

        private void OnUpdateModeContentRendered(object sender, EventArgs e)
        {
            ContentRendered -= OnUpdateModeContentRendered;
            if (_isUpdateMode && !_isInstalling && !_installFinished)
            {
                StartInstallationAsync();
            }
        }

        private static bool DesktopShortcutExists()
        {
            try
            {
                string userDesktopLink = System.IO.Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "Alpha.lnk"
                );
                string commonDesktopLink = System.IO.Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                    "Alpha.lnk"
                );
                return File.Exists(userDesktopLink) || File.Exists(commonDesktopLink);
            }
            catch
            {
                return false;
            }
        }

        private void BuildUi()
        {
            Grid outerRoot = new Grid();
            outerRoot.Background = Brushes.Transparent;

            LinearGradientBrush borderGrad = new LinearGradientBrush();
            borderGrad.StartPoint = new Point(0, 0);
            borderGrad.EndPoint = new Point(1, 1);
            borderGrad.GradientStops.Add(new GradientStop(Color.FromArgb(200, 96, 165, 250), 0.0));
            borderGrad.GradientStops.Add(new GradientStop(Color.FromArgb(190, 168, 85, 247), 0.5));
            borderGrad.GradientStops.Add(new GradientStop(Color.FromArgb(170, 56, 189, 248), 1.0));

            LinearGradientBrush cardBg = new LinearGradientBrush();
            cardBg.StartPoint = new Point(0.2, 0);
            cardBg.EndPoint = new Point(0.8, 1);
            cardBg.GradientStops.Add(new GradientStop(Color.FromRgb(12, 15, 34), 0.0));
            cardBg.GradientStops.Add(new GradientStop(Color.FromRgb(6, 7, 17), 0.55));
            cardBg.GradientStops.Add(new GradientStop(Color.FromRgb(10, 8, 25), 1.0));

            _cardBorder = new Border();
            _cardBorder.Width = 548;
            _cardBorder.Height = 568;
            _cardBorder.CornerRadius = new CornerRadius(20);
            _cardBorder.BorderThickness = new Thickness(1.25);
            _cardBorder.BorderBrush = borderGrad;
            _cardBorder.Background = cardBg;
            _cardBorder.ClipToBounds = true;

            _cardShadow = new DropShadowEffect();
            _cardShadow.Color = Color.FromRgb(5, 8, 22);
            _cardShadow.BlurRadius = 24;
            _cardShadow.ShadowDepth = 0;
            _cardShadow.Opacity = 0.85;
            _cardBorder.Effect = _cardShadow;
            _cardBorder.MouseLeftButtonDown += OnCardMouseDown;

            Grid cardGrid = new Grid();
            cardGrid.Clip = new RectangleGeometry(new Rect(0, 0, 546, 566), 19, 19);

            // Fondo radial ambiental superior
            Ellipse topGlow = new Ellipse();
            topGlow.Width = 340;
            topGlow.Height = 340;
            topGlow.HorizontalAlignment = HorizontalAlignment.Center;
            topGlow.VerticalAlignment = VerticalAlignment.Top;
            topGlow.Margin = new Thickness(0, -48, 0, 0);
            topGlow.IsHitTestVisible = false;
            RadialGradientBrush glowBrush = new RadialGradientBrush();
            glowBrush.GradientStops.Add(new GradientStop(Color.FromArgb(64, 96, 165, 250), 0.0));
            glowBrush.GradientStops.Add(new GradientStop(Color.FromArgb(46, 168, 85, 247), 0.45));
            glowBrush.GradientStops.Add(new GradientStop(Color.FromArgb(0, 6, 7, 17), 1.0));
            topGlow.Fill = glowBrush;
            cardGrid.Children.Add(topGlow);

            // Cabecera mínima superior (badge + botón cerrar)
            Grid topBar = new Grid();
            topBar.Height = 38;
            topBar.VerticalAlignment = VerticalAlignment.Top;
            topBar.Margin = new Thickness(18, 10, 14, 0);

            TextBlock badgeText = new TextBlock();
            badgeText.Text = _isUpdateMode ? "ALPHA GENESIS OS · ACTUALIZACIÓN" : "ALPHA GENESIS OS";
            badgeText.FontFamily = new FontFamily("Consolas, Segoe UI");
            badgeText.FontSize = 10;
            badgeText.FontWeight = FontWeights.SemiBold;
            badgeText.Foreground = new SolidColorBrush(Color.FromArgb(145, 148, 163, 184));
            badgeText.VerticalAlignment = VerticalAlignment.Center;
            topBar.Children.Add(badgeText);

            _btnCloseTop = CreateIconButton("✕", 28);
            _btnCloseTop.HorizontalAlignment = HorizontalAlignment.Right;
            _btnCloseTop.VerticalAlignment = VerticalAlignment.Center;
            _btnCloseTop.Click += OnCancelOrCloseClick;
            topBar.Children.Add(_btnCloseTop);
            cardGrid.Children.Add(topBar);

            // Contenido principal apilado
            StackPanel content = new StackPanel();
            content.Margin = new Thickness(34, 24, 34, 22);
            content.HorizontalAlignment = HorizontalAlignment.Center;

            // Escenario Holográfico (Semilla de la Vida + Logo Alpha)
            content.Children.Add(BuildHeroStage());

            // Título y subtítulo
            TextBlock titleText = new TextBlock();
            titleText.Text = "A L P H A   G E N E S I S";
            titleText.FontFamily = new FontFamily("Segoe UI");
            titleText.FontSize = 22;
            titleText.FontWeight = FontWeights.Bold;
            titleText.Foreground = Brushes.White;
            titleText.HorizontalAlignment = HorizontalAlignment.Center;
            titleText.Margin = new Thickness(0, 6, 0, 2);
            content.Children.Add(titleText);

            TextBlock subText = new TextBlock();
            subText.Text = _isUpdateMode
                ? string.Format("Actualizando con Holo-HUD · v{0}", _appVersion)
                : string.Format("Instalador Inteligente · v{0}", _appVersion);
            subText.FontFamily = new FontFamily("Segoe UI");
            subText.FontSize = 12.5;
            subText.Foreground = new SolidColorBrush(Color.FromRgb(148, 163, 184));
            subText.HorizontalAlignment = HorizontalAlignment.Center;
            subText.Margin = new Thickness(0, 0, 0, 16);
            content.Children.Add(subText);

            // Pill Destino + Cambiar carpeta
            content.Children.Add(BuildDestinationPill());

            // Barra de progreso neón
            content.Children.Add(BuildProgressSection());

            // Dos checks compactos
            content.Children.Add(BuildQuickOptionsRow());

            // Opción A: Aceptación legal integrada
            content.Children.Add(BuildLegalAcceptanceRow());

            // Botón principal "Instalar Alpha" + enlace "Cancelar"
            content.Children.Add(BuildActionFooter());

            cardGrid.Children.Add(content);

            // Modal oscuro superpuesto de Términos y Privacidad (Opción A)
            _legalModalOverlay = BuildLegalModalOverlay();
            cardGrid.Children.Add(_legalModalOverlay);

            _cardBorder.Child = cardGrid;
            outerRoot.Children.Add(_cardBorder);
            Content = outerRoot;
        }

        private Grid BuildHeroStage()
        {
            Grid stage = new Grid();
            stage.Width = 176;
            stage.Height = 176;
            stage.HorizontalAlignment = HorizontalAlignment.Center;

            // Anillo HUD exterior rotatorio con trazos discontinuos
            Canvas outerCanvas = new Canvas();
            outerCanvas.Width = 176;
            outerCanvas.Height = 176;
            _outerRingRotate = new RotateTransform(0, 88, 88);
            outerCanvas.RenderTransform = _outerRingRotate;

            Ellipse dashRing = new Ellipse();
            dashRing.Width = 166;
            dashRing.Height = 166;
            dashRing.Stroke = new SolidColorBrush(Color.FromArgb(95, 96, 165, 250));
            dashRing.StrokeThickness = 1.0;
            dashRing.StrokeDashArray = new DoubleCollection(new double[] { 6, 6 });
            Canvas.SetLeft(dashRing, 5);
            Canvas.SetTop(dashRing, 5);
            outerCanvas.Children.Add(dashRing);

            // Marcas radiales doradas / azules
            for (int deg = 0; deg < 360; deg += 30)
            {
                double rad = deg * Math.PI / 180.0;
                double r1 = 76;
                double r2 = (deg % 90 == 0) ? 85 : 81;
                Line tick = new Line();
                tick.X1 = 88 + r1 * Math.Cos(rad);
                tick.Y1 = 88 + r1 * Math.Sin(rad);
                tick.X2 = 88 + r2 * Math.Cos(rad);
                tick.Y2 = 88 + r2 * Math.Sin(rad);
                tick.Stroke = (deg % 90 == 0)
                    ? new SolidColorBrush(Color.FromArgb(180, 251, 191, 36))
                    : new SolidColorBrush(Color.FromArgb(110, 96, 165, 250));
                tick.StrokeThickness = (deg % 90 == 0) ? 1.4 : 0.9;
                outerCanvas.Children.Add(tick);
            }
            stage.Children.Add(outerCanvas);

            // Geometría Sagrada (Semilla de la Vida) rotatoria suave
            Canvas seedCanvas = new Canvas();
            seedCanvas.Width = 176;
            seedCanvas.Height = 176;
            _innerRingRotate = new RotateTransform(0, 88, 88);
            seedCanvas.RenderTransform = _innerRingRotate;

            double seedRadius = 31.0;
            AddSeedCircle(seedCanvas, 88, 88, seedRadius, Color.FromArgb(62, 168, 85, 247));
            for (int k = 0; k < 6; k++)
            {
                double angle = k * Math.PI / 3.0;
                double cx = 88 + seedRadius * Math.Cos(angle);
                double cy = 88 + seedRadius * Math.Sin(angle);
                AddSeedCircle(seedCanvas, cx, cy, seedRadius, Color.FromArgb(52, 96, 165, 250));
            }
            AddSeedCircle(seedCanvas, 88, 88, 63.0, Color.FromArgb(72, 139, 92, 246));
            stage.Children.Add(seedCanvas);

            // Emblema circular Alpha centrado
            LinearGradientBrush logoRingBrush = new LinearGradientBrush();
            logoRingBrush.StartPoint = new Point(0, 0);
            logoRingBrush.EndPoint = new Point(1, 1);
            logoRingBrush.GradientStops.Add(new GradientStop(Color.FromRgb(96, 165, 250), 0.0));
            logoRingBrush.GradientStops.Add(new GradientStop(Color.FromRgb(168, 85, 247), 0.55));
            logoRingBrush.GradientStops.Add(new GradientStop(Color.FromRgb(251, 191, 36), 1.0));

            Border logoRim = new Border();
            logoRim.Width = 114;
            logoRim.Height = 114;
            logoRim.CornerRadius = new CornerRadius(57);
            logoRim.Padding = new Thickness(2.2);
            logoRim.Background = logoRingBrush;
            DropShadowEffect logoGlow = new DropShadowEffect();
            logoGlow.Color = Color.FromRgb(139, 92, 246);
            logoGlow.BlurRadius = 24;
            logoGlow.ShadowDepth = 0;
            logoGlow.Opacity = 0.65;
            logoRim.Effect = logoGlow;

            Border logoClip = new Border();
            logoClip.CornerRadius = new CornerRadius(55);
            logoClip.Background = new SolidColorBrush(Color.FromRgb(6, 6, 15));
            logoClip.ClipToBounds = true;

            Image logoImg = new Image();
            logoImg.Stretch = Stretch.UniformToFill;
            RenderOptions.SetBitmapScalingMode(logoImg, BitmapScalingMode.HighQuality);
            BitmapImage bmp = LoadEmbeddedLogo();
            if (bmp != null)
            {
                logoImg.Source = bmp;
            }
            logoClip.Child = logoImg;
            logoRim.Child = logoClip;
            stage.Children.Add(logoRim);

            return stage;
        }

        private static void AddSeedCircle(Canvas canvas, double cx, double cy, double r, Color strokeColor)
        {
            Ellipse el = new Ellipse();
            el.Width = r * 2;
            el.Height = r * 2;
            el.Stroke = new SolidColorBrush(strokeColor);
            el.StrokeThickness = 0.9;
            Canvas.SetLeft(el, cx - r);
            Canvas.SetTop(el, cy - r);
            canvas.Children.Add(el);
        }

        private static BitmapImage LoadEmbeddedLogo()
        {
            try
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                using (Stream stream = asm.GetManifestResourceStream("alpha-logo.png"))
                {
                    if (stream == null) return null;
                    BitmapImage image = new BitmapImage();
                    image.BeginInit();
                    image.CacheOption = BitmapCacheOption.OnLoad;
                    image.StreamSource = stream;
                    image.EndInit();
                    image.Freeze();
                    return image;
                }
            }
            catch
            {
                return null;
            }
        }

        private Border BuildDestinationPill()
        {
            _destPillBorder = new Border();
            _destPillBorder.Width = 446;
            _destPillBorder.Height = 34;
            _destPillBorder.CornerRadius = new CornerRadius(17);
            _destPillBorder.Background = new SolidColorBrush(Color.FromArgb(205, 14, 18, 38));
            _destPillBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(30, 41, 59));
            _destPillBorder.BorderThickness = new Thickness(1);
            _destPillBorder.Padding = new Thickness(14, 0, 14, 0);
            _destPillBorder.Margin = new Thickness(0, 0, 0, 14);

            Grid row = new Grid();
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            TextBlock lbl = new TextBlock();
            lbl.Text = "Destino: ";
            lbl.FontSize = 11.5;
            lbl.Foreground = new SolidColorBrush(Color.FromRgb(148, 163, 184));
            lbl.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(lbl, 0);
            row.Children.Add(lbl);

            _txtDestDisplay = new TextBlock();
            _txtDestDisplay.Text = FormatDisplayPath(_installDir);
            _txtDestDisplay.ToolTip = _installDir;
            _txtDestDisplay.FontFamily = new FontFamily("Consolas, Segoe UI");
            _txtDestDisplay.FontSize = 11;
            _txtDestDisplay.Foreground = new SolidColorBrush(Color.FromRgb(226, 232, 240));
            _txtDestDisplay.VerticalAlignment = VerticalAlignment.Center;
            _txtDestDisplay.TextTrimming = TextTrimming.CharacterEllipsis;
            Grid.SetColumn(_txtDestDisplay, 1);
            row.Children.Add(_txtDestDisplay);

            StackPanel actionSide = new StackPanel();
            actionSide.Orientation = Orientation.Horizontal;
            actionSide.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(actionSide, 2);

            _linkChangeDot = new TextBlock();
            _linkChangeDot.Text = " · ";
            _linkChangeDot.FontSize = 12;
            _linkChangeDot.Foreground = new SolidColorBrush(Color.FromRgb(100, 116, 139));
            actionSide.Children.Add(_linkChangeDot);

            _linkChangeDir = new TextBlock();
            _linkChangeDir.Text = "Cambiar carpeta";
            _linkChangeDir.FontSize = 11.5;
            _linkChangeDir.FontWeight = FontWeights.SemiBold;
            _linkChangeDir.Foreground = new SolidColorBrush(Color.FromRgb(96, 165, 250));
            _linkChangeDir.Cursor = Cursors.Hand;
            _linkChangeDir.MouseLeftButtonUp += OnChangeFolderClick;
            if (_isUpdateMode)
            {
                _linkChangeDot.Visibility = Visibility.Collapsed;
                _linkChangeDir.Visibility = Visibility.Collapsed;
            }
            actionSide.Children.Add(_linkChangeDir);

            row.Children.Add(actionSide);
            _destPillBorder.Child = row;
            return _destPillBorder;
        }

        private static string FormatDisplayPath(string fullPath)
        {
            if (string.IsNullOrEmpty(fullPath)) return string.Empty;
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrEmpty(localApp) &&
                fullPath.StartsWith(localApp, StringComparison.OrdinalIgnoreCase))
            {
                return "AppData\\Local" + fullPath.Substring(localApp.Length);
            }
            return fullPath;
        }

        private StackPanel BuildProgressSection()
        {
            StackPanel panel = new StackPanel();
            panel.Width = 440;
            panel.Margin = new Thickness(0, 0, 0, 14);

            Border track = new Border();
            track.Width = _progressTrackWidth;
            track.Height = 7;
            track.CornerRadius = new CornerRadius(3.5);
            track.Background = new SolidColorBrush(Color.FromRgb(19, 24, 50));
            track.BorderBrush = new SolidColorBrush(Color.FromArgb(80, 96, 165, 250));
            track.BorderThickness = new Thickness(0.6);
            track.HorizontalAlignment = HorizontalAlignment.Center;
            track.ClipToBounds = true;

            LinearGradientBrush fillGrad = new LinearGradientBrush();
            fillGrad.StartPoint = new Point(0, 0.5);
            fillGrad.EndPoint = new Point(1, 0.5);
            fillGrad.GradientStops.Add(new GradientStop(Color.FromRgb(56, 189, 248), 0.0));
            fillGrad.GradientStops.Add(new GradientStop(Color.FromRgb(168, 85, 247), 1.0));

            _progressFill = new Border();
            _progressFill.HorizontalAlignment = HorizontalAlignment.Left;
            _progressFill.CornerRadius = new CornerRadius(3.5);
            _progressFill.Background = fillGrad;
            _progressFill.Width = 56; // Trazo neón sutil en reposo (propuesta 2)

            _barGlow = new DropShadowEffect();
            _barGlow.Color = Color.FromRgb(56, 189, 248);
            _barGlow.BlurRadius = 10;
            _barGlow.ShadowDepth = 0;
            _barGlow.Opacity = 0.85;
            _progressFill.Effect = _barGlow;

            track.Child = _progressFill;
            panel.Children.Add(track);

            _txtStatus = new TextBlock();
            _txtStatus.Text = _isUpdateMode
                ? "Preparando actualización automática en destino..."
                : "Espacio libre necesario: ~765 MB · Listo para instalar";
            _txtStatus.FontSize = 10.5;
            _txtStatus.Foreground = new SolidColorBrush(Color.FromRgb(148, 163, 184));
            _txtStatus.HorizontalAlignment = HorizontalAlignment.Center;
            _txtStatus.Margin = new Thickness(0, 6, 0, 0);
            _txtStatus.TextTrimming = TextTrimming.CharacterEllipsis;
            panel.Children.Add(_txtStatus);

            return panel;
        }

        private StackPanel BuildQuickOptionsRow()
        {
            StackPanel row = new StackPanel();
            row.Orientation = Orientation.Horizontal;
            row.HorizontalAlignment = HorizontalAlignment.Center;
            row.Margin = new Thickness(0, 0, 0, 12);

            _chkDesktopShortcut = CreateDarkCheckBox(
                "Acceso directo en escritorio",
                _isUpdateMode ? _hadDesktopShortcutBefore : true
            );
            row.Children.Add(WrapOptionPill(_chkDesktopShortcut, new Thickness(0, 0, 10, 0)));

            _chkLaunchAfter = CreateDarkCheckBox("Iniciar al completar", _autoLaunchAfter);
            row.Children.Add(WrapOptionPill(_chkLaunchAfter, new Thickness(0)));

            return row;
        }

        private static Border WrapOptionPill(CheckBox cb, Thickness margin)
        {
            Border pill = new Border();
            pill.CornerRadius = new CornerRadius(11);
            pill.Background = new SolidColorBrush(Color.FromArgb(195, 13, 17, 36));
            pill.BorderBrush = new SolidColorBrush(Color.FromRgb(30, 41, 59));
            pill.BorderThickness = new Thickness(1);
            pill.Padding = new Thickness(10, 6, 12, 6);
            pill.Margin = margin;
            pill.Child = cb;
            return pill;
        }

        private Border BuildLegalAcceptanceRow()
        {
            _legalBoxBorder = new Border();
            _legalBoxBorder.Width = 440;
            _legalBoxBorder.CornerRadius = new CornerRadius(10);
            _legalBoxBorder.Background = new SolidColorBrush(Color.FromArgb(120, 10, 13, 28));
            _legalBoxBorder.BorderBrush = new SolidColorBrush(Color.FromArgb(85, 148, 163, 184));
            _legalBoxBorder.BorderThickness = new Thickness(1);
            _legalBoxBorder.Padding = new Thickness(12, 7, 12, 7);
            _legalBoxBorder.Margin = new Thickness(0, 0, 0, 16);

            StackPanel inner = new StackPanel();
            inner.Orientation = Orientation.Horizontal;
            inner.HorizontalAlignment = HorizontalAlignment.Center;
            inner.VerticalAlignment = VerticalAlignment.Center;

            _chkAcceptLegal = CreateDarkCheckBox(
                _isUpdateMode ? "Consentimiento activo · " : "Acepto los ",
                _isUpdateMode
            );
            _chkAcceptLegal.Checked += OnLegalChanged;
            _chkAcceptLegal.Unchecked += OnLegalChanged;
            if (_isUpdateMode)
            {
                _chkAcceptLegal.IsEnabled = false;
            }
            inner.Children.Add(_chkAcceptLegal);

            TextBlock legalLink = new TextBlock();
            legalLink.FontSize = 11.5;
            legalLink.FontWeight = FontWeights.SemiBold;
            legalLink.Foreground = new SolidColorBrush(Color.FromRgb(96, 165, 250));
            legalLink.Cursor = Cursors.Hand;
            legalLink.VerticalAlignment = VerticalAlignment.Center;
            Underline ul = new Underline(new Run("Términos de Uso y Política de Privacidad"));
            legalLink.Inlines.Add(ul);
            legalLink.MouseLeftButtonUp += OnOpenLegalModalClick;
            inner.Children.Add(legalLink);

            _legalBoxBorder.Child = inner;
            return _legalBoxBorder;
        }

        private StackPanel BuildActionFooter()
        {
            StackPanel footer = new StackPanel();
            footer.HorizontalAlignment = HorizontalAlignment.Center;

            LinearGradientBrush ctaGrad = new LinearGradientBrush();
            ctaGrad.StartPoint = new Point(0, 0.5);
            ctaGrad.EndPoint = new Point(1, 0.5);
            ctaGrad.GradientStops.Add(new GradientStop(Color.FromRgb(37, 99, 235), 0.0));
            ctaGrad.GradientStops.Add(new GradientStop(Color.FromRgb(124, 58, 237), 1.0));

            _btnInstall = new Button();
            _btnInstall.Width = 228;
            _btnInstall.Height = 42;
            _btnInstall.Cursor = Cursors.Hand;
            _btnInstall.BorderThickness = new Thickness(0);
            _btnInstall.Background = ctaGrad;
            _btnInstall.Opacity = _isUpdateMode ? 1.0 : 0.58;
            _btnInstall.Click += OnInstallClick;

            ControlTemplate ctaTemplate = new ControlTemplate(typeof(Button));
            FrameworkElementFactory bd = new FrameworkElementFactory(typeof(Border));
            bd.SetValue(Border.CornerRadiusProperty, new CornerRadius(21));
            bd.SetBinding(Border.BackgroundProperty, new System.Windows.Data.Binding("Background") { RelativeSource = new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.TemplatedParent) });
            FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            bd.AppendChild(cp);
            ctaTemplate.VisualTree = bd;
            _btnInstall.Template = ctaTemplate;

            DropShadowEffect ctaGlow = new DropShadowEffect();
            ctaGlow.Color = Color.FromRgb(99, 102, 241);
            ctaGlow.BlurRadius = 18;
            ctaGlow.ShadowDepth = 0;
            ctaGlow.Opacity = 0.72;
            _btnInstall.Effect = ctaGlow;

            _btnInstallLabel = new TextBlock();
            _btnInstallLabel.Text = _isUpdateMode ? "Actualizando..." : "Instalar Alpha";
            _btnInstallLabel.FontFamily = new FontFamily("Segoe UI");
            _btnInstallLabel.FontSize = 14;
            _btnInstallLabel.FontWeight = FontWeights.SemiBold;
            _btnInstallLabel.Foreground = Brushes.White;
            _btnInstall.Content = _btnInstallLabel;
            footer.Children.Add(_btnInstall);

            _btnCancel = new Button();
            _btnCancel.Content = "Cancelar";
            _btnCancel.Margin = new Thickness(0, 9, 0, 0);
            _btnCancel.Cursor = Cursors.Hand;
            _btnCancel.Foreground = new SolidColorBrush(Color.FromRgb(148, 163, 184));
            _btnCancel.FontSize = 11.5;
            _btnCancel.Background = Brushes.Transparent;
            _btnCancel.BorderThickness = new Thickness(0);
            _btnCancel.Click += OnCancelOrCloseClick;

            ControlTemplate textTemplate = new ControlTemplate(typeof(Button));
            FrameworkElementFactory tcp = new FrameworkElementFactory(typeof(ContentPresenter));
            tcp.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            textTemplate.VisualTree = tcp;
            _btnCancel.Template = textTemplate;
            footer.Children.Add(_btnCancel);

            return footer;
        }

        private Grid BuildLegalModalOverlay()
        {
            Grid overlay = new Grid();
            overlay.Background = new SolidColorBrush(Color.FromArgb(224, 4, 5, 12));
            overlay.Visibility = Visibility.Collapsed;

            Border modal = new Border();
            modal.Width = 486;
            modal.Height = 472;
            modal.CornerRadius = new CornerRadius(16);
            modal.Background = new SolidColorBrush(Color.FromRgb(11, 14, 30));
            modal.BorderBrush = new SolidColorBrush(Color.FromRgb(79, 70, 229));
            modal.BorderThickness = new Thickness(1.2);
            modal.Padding = new Thickness(22, 18, 22, 18);

            Grid modalGrid = new Grid();
            modalGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            modalGrid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            modalGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            Grid header = new Grid();
            TextBlock hTitle = new TextBlock();
            hTitle.Text = "Términos de Uso y Privacidad · Alpha Genesis";
            hTitle.FontSize = 14;
            hTitle.FontWeight = FontWeights.Bold;
            hTitle.Foreground = Brushes.White;
            hTitle.VerticalAlignment = VerticalAlignment.Center;
            header.Children.Add(hTitle);

            Button hClose = CreateIconButton("✕", 26);
            hClose.HorizontalAlignment = HorizontalAlignment.Right;
            hClose.Click += OnCloseLegalModalClick;
            header.Children.Add(hClose);
            Grid.SetRow(header, 0);
            modalGrid.Children.Add(header);

            ScrollViewer scroll = new ScrollViewer();
            scroll.Margin = new Thickness(0, 10, 0, 12);
            scroll.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            scroll.Resources.Add(typeof(ScrollBar), CreateDarkScrollBarStyle());

            TextBlock legalBody = new TextBlock();
            legalBody.TextWrapping = TextWrapping.Wrap;
            legalBody.FontSize = 11;
            legalBody.LineHeight = 16.2;
            legalBody.Padding = new Thickness(0, 0, 8, 0);
            legalBody.Foreground = new SolidColorBrush(Color.FromRgb(203, 213, 225));
            legalBody.Text =
                "1. LICENCIA DE USO (VERSIÓN BETA)\n" +
                "Alpha Genesis se distribuye en fase Beta para pruebas autorizadas y asistencia personal o técnica. Al instalar la aplicación aceptas recibir actualizaciones automáticas cuando estén disponibles.\n\n" +
                "2. PRIVACIDAD Y ALMACENAMIENTO LOCAL\n" +
                "Tu configuración, preferencias, documentos generados y memoria local permanecen en tu dispositivo. Las integraciones externas (Alpha Cloud Gateway, Google Calendar/Gmail o Notion) solo se conectan si tú las configuras y autorizas expresamente.\n\n" +
                "3. PERMISOS Y TELEMETRÍA OPCIONAL\n" +
                "El uso de micrófono, captura de pantalla y envío de reportes técnicos de error es completamente configurable desde 'Ayuda y Consentimientos' dentro de Alpha. Nunca recopilamos contraseñas, tokens privados ni claves de API en los diagnósticos.\n\n" +
                "4. ASISTENCIA POR IA Y RESPONSABILIDAD\n" +
                "Alpha actúa como asistente operativo y de desarrollo. Revisa siempre archivos importantes, documentos Office, correos o acciones críticas antes de utilizarlos en producción o entornos financieros.";
            scroll.Content = legalBody;
            Grid.SetRow(scroll, 1);
            modalGrid.Children.Add(scroll);

            StackPanel btnRow = new StackPanel();
            btnRow.Orientation = Orientation.Horizontal;
            btnRow.HorizontalAlignment = HorizontalAlignment.Right;

            Button btnCloseModal = new Button();
            btnCloseModal.Content = "Cerrar";
            btnCloseModal.Width = 96;
            btnCloseModal.Height = 34;
            btnCloseModal.Margin = new Thickness(0, 0, 10, 0);
            btnCloseModal.Cursor = Cursors.Hand;
            btnCloseModal.Foreground = new SolidColorBrush(Color.FromRgb(203, 213, 225));
            btnCloseModal.Background = new SolidColorBrush(Color.FromRgb(24, 30, 54));
            btnCloseModal.BorderThickness = new Thickness(0);
            btnCloseModal.Click += OnCloseLegalModalClick;
            ApplyRoundedButtonTemplate(btnCloseModal, 10);
            btnRow.Children.Add(btnCloseModal);

            Button btnAcceptModal = new Button();
            btnAcceptModal.Content = "Aceptar términos";
            btnAcceptModal.Width = 148;
            btnAcceptModal.Height = 34;
            btnAcceptModal.Cursor = Cursors.Hand;
            btnAcceptModal.Foreground = Brushes.White;
            btnAcceptModal.FontWeight = FontWeights.SemiBold;
            LinearGradientBrush modalOkGrad = new LinearGradientBrush(
                Color.FromRgb(37, 99, 235),
                Color.FromRgb(124, 58, 237),
                0
            );
            btnAcceptModal.Background = modalOkGrad;
            btnAcceptModal.BorderThickness = new Thickness(0);
            btnAcceptModal.Click += OnAcceptModalClick;
            ApplyRoundedButtonTemplate(btnAcceptModal, 10);
            btnRow.Children.Add(btnAcceptModal);

            Grid.SetRow(btnRow, 2);
            modalGrid.Children.Add(btnRow);

            modal.Child = modalGrid;
            overlay.Children.Add(modal);
            return overlay;
        }

        private static Style CreateDarkScrollBarStyle()
        {
            string xaml =
                "<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' TargetType='ScrollBar'>" +
                "  <Setter Property='Width' Value='6'/>" +
                "  <Setter Property='MinWidth' Value='6'/>" +
                "  <Setter Property='Background' Value='Transparent'/>" +
                "  <Setter Property='Template'>" +
                "    <Setter.Value>" +
                "      <ControlTemplate TargetType='ScrollBar'>" +
                "        <Border Background='#203045' CornerRadius='3'>" +
                "          <Track Name='PART_Track' IsDirectionReversed='True'>" +
                "            <Track.Thumb>" +
                "              <Thumb>" +
                "                <Thumb.Template>" +
                "                  <ControlTemplate TargetType='Thumb'>" +
                "                    <Border Background='#6366F1' CornerRadius='3'/>" +
                "                  </ControlTemplate>" +
                "                </Thumb.Template>" +
                "              </Thumb>" +
                "            </Track.Thumb>" +
                "          </Track>" +
                "        </Border>" +
                "      </ControlTemplate>" +
                "    </Setter.Value>" +
                "  </Setter>" +
                "</Style>";
            return (Style)System.Windows.Markup.XamlReader.Parse(xaml);
        }

        private static void ApplyRoundedButtonTemplate(Button btn, double radius)
        {
            ControlTemplate tpl = new ControlTemplate(typeof(Button));
            FrameworkElementFactory bd = new FrameworkElementFactory(typeof(Border));
            bd.SetValue(Border.CornerRadiusProperty, new CornerRadius(radius));
            bd.SetBinding(Border.BackgroundProperty, new System.Windows.Data.Binding("Background") { RelativeSource = new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.TemplatedParent) });
            FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            bd.AppendChild(cp);
            tpl.VisualTree = bd;
            btn.Template = tpl;
        }

        private static Button CreateIconButton(string text, double size)
        {
            Button btn = new Button();
            btn.Width = size;
            btn.Height = size;
            btn.Content = text;
            btn.FontSize = 12;
            btn.Foreground = new SolidColorBrush(Color.FromRgb(148, 163, 184));
            btn.Background = new SolidColorBrush(Color.FromArgb(40, 255, 255, 255));
            btn.BorderThickness = new Thickness(0);
            btn.Cursor = Cursors.Hand;
            ApplyRoundedButtonTemplate(btn, size / 2.0);
            return btn;
        }

        private static CheckBox CreateDarkCheckBox(string label, bool isChecked)
        {
            CheckBox cb = new CheckBox();
            cb.IsChecked = isChecked;
            cb.Content = label;
            cb.FontSize = 11.5;
            cb.Foreground = new SolidColorBrush(Color.FromRgb(226, 232, 240));
            cb.Cursor = Cursors.Hand;
            cb.VerticalContentAlignment = VerticalAlignment.Center;

            ControlTemplate tpl = new ControlTemplate(typeof(CheckBox));
            FrameworkElementFactory sp = new FrameworkElementFactory(typeof(StackPanel));
            sp.SetValue(StackPanel.OrientationProperty, Orientation.Horizontal);
            sp.SetValue(StackPanel.VerticalAlignmentProperty, VerticalAlignment.Center);

            FrameworkElementFactory box = new FrameworkElementFactory(typeof(Border));
            box.Name = "Box";
            box.SetValue(Border.WidthProperty, 15.0);
            box.SetValue(Border.HeightProperty, 15.0);
            box.SetValue(Border.CornerRadiusProperty, new CornerRadius(4));
            box.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            box.SetValue(Border.BorderBrushProperty, new SolidColorBrush(Color.FromRgb(71, 85, 105)));
            box.SetValue(Border.BackgroundProperty, new SolidColorBrush(Color.FromRgb(15, 23, 42)));
            box.SetValue(Border.MarginProperty, new Thickness(0, 0, 7, 0));

            FrameworkElementFactory checkMark = new FrameworkElementFactory(typeof(TextBlock));
            checkMark.Name = "Mark";
            checkMark.SetValue(TextBlock.TextProperty, "✓");
            checkMark.SetValue(TextBlock.FontSizeProperty, 10.5);
            checkMark.SetValue(TextBlock.FontWeightProperty, FontWeights.Bold);
            checkMark.SetValue(TextBlock.ForegroundProperty, Brushes.White);
            checkMark.SetValue(TextBlock.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            checkMark.SetValue(TextBlock.VerticalAlignmentProperty, VerticalAlignment.Center);
            checkMark.SetValue(TextBlock.VisibilityProperty, Visibility.Collapsed);
            box.AppendChild(checkMark);

            FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);

            sp.AppendChild(box);
            sp.AppendChild(cp);
            tpl.VisualTree = sp;

            Trigger checkedTrigger = new Trigger();
            checkedTrigger.Property = ToggleButton.IsCheckedProperty;
            checkedTrigger.Value = true;
            checkedTrigger.Setters.Add(new Setter(Border.BackgroundProperty, new SolidColorBrush(Color.FromRgb(99, 102, 241)), "Box"));
            checkedTrigger.Setters.Add(new Setter(Border.BorderBrushProperty, new SolidColorBrush(Color.FromRgb(96, 165, 250)), "Box"));
            checkedTrigger.Setters.Add(new Setter(TextBlock.VisibilityProperty, Visibility.Visible, "Mark"));
            tpl.Triggers.Add(checkedTrigger);

            cb.Template = tpl;
            return cb;
        }

        private void StartHudAnimations()
        {
            DoubleAnimation outerAnim = new DoubleAnimation(0, 360, TimeSpan.FromSeconds(28));
            outerAnim.RepeatBehavior = RepeatBehavior.Forever;
            Timeline.SetDesiredFrameRate(outerAnim, 20);
            _outerRingRotate.BeginAnimation(RotateTransform.AngleProperty, outerAnim);

            DoubleAnimation innerAnim = new DoubleAnimation(360, 0, TimeSpan.FromSeconds(20));
            innerAnim.RepeatBehavior = RepeatBehavior.Forever;
            Timeline.SetDesiredFrameRate(innerAnim, 20);
            _innerRingRotate.BeginAnimation(RotateTransform.AngleProperty, innerAnim);
        }

        private void SetLowCpuInstallMode(bool active)
        {
            Dispatcher.BeginInvoke(new Action(delegate
            {
                if (active)
                {
                    _outerRingRotate.BeginAnimation(RotateTransform.AngleProperty, null);
                    _innerRingRotate.BeginAnimation(RotateTransform.AngleProperty, null);
                    if (_cardBorder != null) _cardBorder.Effect = null;
                    if (_progressFill != null) _progressFill.Effect = null;
                }
                else
                {
                    if (_cardBorder != null && _cardShadow != null) _cardBorder.Effect = _cardShadow;
                    if (_progressFill != null && _barGlow != null) _progressFill.Effect = _barGlow;
                    StartHudAnimations();
                }
            }));
        }

        private void OnCardMouseDown(object sender, MouseButtonEventArgs e)
        {
            if (e.LeftButton == MouseButtonState.Pressed &&
                _legalModalOverlay.Visibility != Visibility.Visible)
            {
                try
                {
                    DragMove();
                }
                catch
                {
                }
            }
        }

        private void OnChangeFolderClick(object sender, MouseButtonEventArgs e)
        {
            if (_isInstalling || _installFinished) return;

            using (WinForms.FolderBrowserDialog dlg = new WinForms.FolderBrowserDialog())
            {
                dlg.Description = "Selecciona la carpeta donde instalar Alpha Genesis";
                dlg.SelectedPath = Directory.Exists(_installDir)
                    ? _installDir
                    : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                dlg.ShowNewFolderButton = true;

                if (dlg.ShowDialog() == WinForms.DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.SelectedPath))
                {
                    string chosen = dlg.SelectedPath.TrimEnd('\\');
                    string leaf = System.IO.Path.GetFileName(chosen);
                    if (!string.Equals(leaf, "Alpha", StringComparison.OrdinalIgnoreCase))
                    {
                        chosen = System.IO.Path.Combine(chosen, "Alpha");
                    }
                    _installDir = chosen;
                    _txtDestDisplay.Text = FormatDisplayPath(_installDir);
                    _txtDestDisplay.ToolTip = _installDir;
                }
            }
        }

        private void OnOpenLegalModalClick(object sender, MouseButtonEventArgs e)
        {
            _legalModalOverlay.Visibility = Visibility.Visible;
        }

        private void OnCloseLegalModalClick(object sender, RoutedEventArgs e)
        {
            _legalModalOverlay.Visibility = Visibility.Collapsed;
        }

        private void OnAcceptModalClick(object sender, RoutedEventArgs e)
        {
            _chkAcceptLegal.IsChecked = true;
            _legalModalOverlay.Visibility = Visibility.Collapsed;
        }

        private void OnLegalChanged(object sender, RoutedEventArgs e)
        {
            bool accepted = (_chkAcceptLegal.IsChecked == true);
            _btnInstall.Opacity = accepted ? 1.0 : 0.58;
            if (accepted)
            {
                _legalBoxBorder.BorderBrush = new SolidColorBrush(Color.FromArgb(140, 96, 165, 250));
                if (!_isInstalling && !_installFinished)
                {
                    _txtStatus.Foreground = new SolidColorBrush(Color.FromRgb(148, 163, 184));
                    _txtStatus.Text = "Términos aceptados · Pulsa 'Instalar Alpha' para comenzar";
                }
            }
            else
            {
                _legalBoxBorder.BorderBrush = new SolidColorBrush(Color.FromArgb(85, 148, 163, 184));
            }
        }

        private void OnCancelOrCloseClick(object sender, RoutedEventArgs e)
        {
            if (_isInstalling) return;
            Close();
        }

        private void OnInstallClick(object sender, RoutedEventArgs e)
        {
            if (_installFinished)
            {
                LaunchInstalledAppAndClose();
                return;
            }
            if (_isInstalling) return;

            if (_chkAcceptLegal.IsChecked != true)
            {
                _legalBoxBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(251, 191, 36));
                _txtStatus.Foreground = new SolidColorBrush(Color.FromRgb(253, 224, 71));
                _txtStatus.Text = "Marca 'Acepto los Términos de Uso y Política de Privacidad' para continuar";
                return;
            }

            StartInstallationAsync();
        }

        private void StartInstallationAsync()
        {
            _isInstalling = true;
            _btnCancel.IsEnabled = false;
            _btnCancel.Opacity = 0.35;
            _btnCloseTop.IsEnabled = false;
            _btnCloseTop.Opacity = 0.35;
            _chkDesktopShortcut.IsEnabled = false;
            _chkLaunchAfter.IsEnabled = false;
            _chkAcceptLegal.IsEnabled = false;
            _linkChangeDir.IsEnabled = false;
            _linkChangeDir.Opacity = 0.45;
            _btnInstallLabel.Text = "Instalando...";

            bool wantDesktopShortcut = (_chkDesktopShortcut.IsChecked == true);
            bool launchAfter = (_chkLaunchAfter.IsChecked == true);
            string targetDir = _installDir;

            SetLowCpuInstallMode(true);

            Thread worker = new Thread(new ThreadStart(delegate
            {
                string tempPayload = null;
                try
                {
                    SaveLegalConsentRecord();

                    if (_isPreview || !Program.HasEmbeddedPayload())
                    {
                        RunPreviewSimulation(launchAfter);
                        return;
                    }

                    UpdateProgressUi(0.03, "Extrayendo paquete de instalación...");
                    tempPayload = Program.ExtractPayload(delegate (double ratio)
                    {
                        UpdateProgressUi(0.03 + ratio * 0.15, "Extrayendo paquete de instalación...");
                    });

                    DateTime installStartedUtc = DateTime.UtcNow.AddSeconds(-2);
                    int baselineFiles = 0;
                    long baselineBytes = 0;
                    MeasureDirectorySafe(targetDir, out baselineFiles, out baselineBytes);

                    UpdateProgressUi(0.19, "Descomprimiendo núcleo Alpha Genesis...");
                    bool processDone = false;

                    Thread monitorThread = new Thread(new ThreadStart(delegate
                    {
                        double currentVisual = 0.19;
                        long lastTempBytes = 0;
                        int copyIdleTicks = 0;
                        double estimatedTempMb = 1050.0;

                        while (!processDone)
                        {
                            Thread.Sleep(650);
                            if (processDone) break;

                            int tempFiles = 0;
                            long tempBytes = MeasureNewestNsisTempBytes(installStartedUtc, out tempFiles);
                            int destFiles = 0;
                            long destBytes = 0;
                            MeasureDirectorySafe(targetDir, out destFiles, out destBytes);

                            double targetMb = (double)destBytes / (1024.0 * 1024.0);
                            double tempMb = (double)tempBytes / (1024.0 * 1024.0);
                            bool copyingStarted = (destFiles > baselineFiles + 15) || (targetMb > ((double)baselineBytes / (1024.0 * 1024.0)) + 25.0);

                            if (!copyingStarted && tempBytes > 0)
                            {
                                if (tempMb > estimatedTempMb * 0.92)
                                {
                                    estimatedTempMb = tempMb * 1.15;
                                }
                                double ratio = Math.Min(1.0, tempMb / estimatedTempMb);
                                double nextVal = Math.Max(currentVisual, 0.19 + ratio * 0.37);
                                currentVisual = Math.Min(0.56, nextVal);
                                UpdateProgressUi(
                                    currentVisual,
                                    string.Format("Descomprimiendo archivos ({0:0} MB · {1} archivos)...", tempMb, tempFiles)
                                );
                            }
                            else if (copyingStarted)
                            {
                                int effectiveFiles = Math.Max(1, destFiles);
                                double fileRatio = Math.Min(1.0, (double)effectiveFiles / 15500.0);
                                double nextVal = Math.Max(currentVisual, 0.56 + fileRatio * 0.38);
                                if (Math.Abs(nextVal - currentVisual) < 0.001 && currentVisual < 0.94)
                                {
                                    copyIdleTicks++;
                                    if (copyIdleTicks % 3 == 0) nextVal = Math.Min(0.94, currentVisual + 0.004);
                                }
                                currentVisual = Math.Min(0.94, nextVal);
                                UpdateProgressUi(
                                    currentVisual,
                                    string.Format("Copiando archivos en destino ({0} archivos · {1:0} MB)...", effectiveFiles, targetMb)
                                );
                            }
                            else
                            {
                                if (tempBytes == lastTempBytes && currentVisual < 0.50)
                                {
                                    copyIdleTicks++;
                                    if (copyIdleTicks % 4 == 0) currentVisual = Math.Min(0.50, currentVisual + 0.005);
                                }
                                lastTempBytes = tempBytes;
                                UpdateProgressUi(currentVisual, "Preparando archivos del sistema...");
                            }
                        }
                    }));
                    monitorThread.IsBackground = true;
                    monitorThread.Start();

                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = tempPayload;
                    // Regla estricta NSIS: /D= debe ir último y SIN comillas
                    psi.Arguments = "/S /D=" + targetDir;
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;

                    int exitCode = 1;
                    using (Process proc = Process.Start(psi))
                    {
                        if (proc != null)
                        {
                            proc.WaitForExit();
                            exitCode = proc.ExitCode;
                        }
                    }
                    processDone = true;

                    if (exitCode != 0)
                    {
                        throw new InvalidOperationException("El paquete de instalación devolvió el código " + exitCode + ".");
                    }

                    UpdateProgressUi(0.96, "Configurando accesos directos...");
                    ApplyDesktopShortcutPreference(targetDir, wantDesktopShortcut);

                    UpdateProgressUi(1.0, _isUpdateMode ? "¡Alpha Genesis actualizado correctamente!" : "¡Alpha Genesis instalado correctamente!");
                    SetLowCpuInstallMode(false);
                    CompleteInstallOnUi(launchAfter);
                }
                catch (Exception ex)
                {
                    SetLowCpuInstallMode(false);
                    FailInstallOnUi(ex.Message);
                }
                finally
                {
                    Program.TryDeleteFile(tempPayload);
                }
            }));
            worker.IsBackground = true;
            worker.Start();
        }

        private void RunPreviewSimulation(bool launchAfter)
        {
            UpdateProgressUi(0.25, "Vista previa · Verificando ruta...");
            Thread.Sleep(500);
            UpdateProgressUi(0.62, "Vista previa · Simulando instalación...");
            Thread.Sleep(600);
            UpdateProgressUi(1.0, "Vista previa completada");
            Dispatcher.BeginInvoke(new Action(delegate
            {
                _isInstalling = false;
                _btnCancel.IsEnabled = true;
                _btnCancel.Opacity = 1.0;
                _btnCloseTop.IsEnabled = true;
                _btnCloseTop.Opacity = 1.0;
                _btnInstallLabel.Text = launchAfter ? "Listo (Vista previa)" : "Instalar Alpha";
                SetLowCpuInstallMode(false);
            }));
        }

        private void UpdateProgressUi(double ratio, string message)
        {
            double clamped = Math.Max(0.0, Math.Min(1.0, ratio));
            Dispatcher.BeginInvoke(new Action(delegate
            {
                _progressFill.Width = Math.Max(14.0, clamped * _progressTrackWidth);
                _txtStatus.Foreground = new SolidColorBrush(Color.FromRgb(203, 213, 225));
                _txtStatus.Text = message;
            }));
        }

        private void CompleteInstallOnUi(bool launchAfter)
        {
            Dispatcher.BeginInvoke(new Action(delegate
            {
                _isInstalling = false;
                _installFinished = true;
                _btnCancel.IsEnabled = true;
                _btnCancel.Opacity = 1.0;
                _btnCancel.Content = "Cerrar";
                _btnCloseTop.IsEnabled = true;
                _btnCloseTop.Opacity = 1.0;
                _txtStatus.Foreground = new SolidColorBrush(Color.FromRgb(110, 231, 183));
                _btnInstallLabel.Text = "Abrir Alpha ahora";

                if (launchAfter)
                {
                    System.Windows.Threading.DispatcherTimer closeTimer = new System.Windows.Threading.DispatcherTimer();
                    closeTimer.Interval = TimeSpan.FromMilliseconds(_isUpdateMode ? 550 : 900);
                    closeTimer.Tick += delegate
                    {
                        closeTimer.Stop();
                        LaunchInstalledAppAndClose();
                    };
                    closeTimer.Start();
                }
            }));
        }

        private void FailInstallOnUi(string errorMsg)
        {
            Dispatcher.BeginInvoke(new Action(delegate
            {
                _isInstalling = false;
                _btnCancel.IsEnabled = true;
                _btnCancel.Opacity = 1.0;
                _btnCloseTop.IsEnabled = true;
                _btnCloseTop.Opacity = 1.0;
                _chkDesktopShortcut.IsEnabled = true;
                _chkLaunchAfter.IsEnabled = true;
                _chkAcceptLegal.IsEnabled = true;
                _linkChangeDir.IsEnabled = true;
                _linkChangeDir.Opacity = 1.0;
                _btnInstallLabel.Text = "Reintentar";
                _txtStatus.Foreground = new SolidColorBrush(Color.FromRgb(252, 165, 165));
                _txtStatus.Text = "Error: " + errorMsg;
            }));
        }

        private void LaunchInstalledAppAndClose()
        {
            try
            {
                string exePath = System.IO.Path.Combine(_installDir, "Alpha.exe");
                if (File.Exists(exePath))
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = exePath;
                    psi.WorkingDirectory = _installDir;
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                }
            }
            catch
            {
            }
            Close();
        }

        private void SaveLegalConsentRecord()
        {
            try
            {
                string appDataDir = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                string alphaDir = System.IO.Path.Combine(appDataDir, "alpha-addiction");
                if (!Directory.Exists(alphaDir))
                {
                    Directory.CreateDirectory(alphaDir);
                }

                string consentFile = System.IO.Path.Combine(alphaDir, "legal-consent.json");
                string json = string.Format(
                    "{{\n  \"accepted\": true,\n  \"version\": \"{0}\",\n  \"acceptedAt\": \"{1}\",\n  \"source\": \"holo-hud-installer\"\n}}\n",
                    _appVersion.Replace("\"", ""),
                    DateTime.UtcNow.ToString("o")
                );
                File.WriteAllText(consentFile, json, Encoding.UTF8);
            }
            catch
            {
            }
        }

        private static void ApplyDesktopShortcutPreference(string targetDir, bool wantShortcut)
        {
            try
            {
                string userDesktopLink = System.IO.Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "Alpha.lnk"
                );
                string commonDesktopLink = System.IO.Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                    "Alpha.lnk"
                );

                if (!wantShortcut)
                {
                    Program.TryDeleteFile(userDesktopLink);
                    Program.TryDeleteFile(commonDesktopLink);
                    return;
                }

                string exePath = System.IO.Path.Combine(targetDir, "Alpha.exe");
                if (!File.Exists(userDesktopLink) && !File.Exists(commonDesktopLink) && File.Exists(exePath))
                {
                    Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                    if (shellType != null)
                    {
                        object shell = Activator.CreateInstance(shellType);
                        object shortcut = shellType.InvokeMember(
                            "CreateShortcut",
                            BindingFlags.InvokeMethod,
                            null,
                            shell,
                            new object[] { userDesktopLink }
                        );
                        Type scType = shortcut.GetType();
                        scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                        scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { targetDir });
                        scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Alpha Genesis Desktop" });
                        scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                        Marshal.FinalReleaseComObject(shortcut);
                        Marshal.FinalReleaseComObject(shell);
                    }
                }
            }
            catch
            {
            }
        }

        private static long MeasureNewestNsisTempBytes(DateTime startedUtc, out int fileCount)
        {
            fileCount = 0;
            try
            {
                string tempRoot = System.IO.Path.GetTempPath();
                string[] dirs = Directory.GetDirectories(tempRoot, "ns*.tmp");
                string newestDir = null;
                DateTime newestTime = startedUtc;
                for (int i = 0; i < dirs.Length; i++)
                {
                    DirectoryInfo di = new DirectoryInfo(dirs[i]);
                    if (di.CreationTimeUtc >= newestTime)
                    {
                        newestTime = di.CreationTimeUtc;
                        newestDir = di.FullName;
                    }
                }
                if (string.IsNullOrEmpty(newestDir)) return 0;
                long totalBytes = 0;
                MeasureDirectorySafe(newestDir, out fileCount, out totalBytes);
                return totalBytes;
            }
            catch
            {
                return 0;
            }
        }

        private static void MeasureDirectorySafe(string rootPath, out int fileCount, out long totalBytes)
        {
            fileCount = 0;
            totalBytes = 0;
            if (string.IsNullOrEmpty(rootPath) || !Directory.Exists(rootPath)) return;

            Stack<string> pending = new Stack<string>();
            pending.Push(rootPath);
            while (pending.Count > 0)
            {
                string current = pending.Pop();
                try
                {
                    string[] files = Directory.GetFiles(current);
                    for (int i = 0; i < files.Length; i++)
                    {
                        try
                        {
                            FileInfo fi = new FileInfo(files[i]);
                            fileCount++;
                            totalBytes += fi.Length;
                        }
                        catch
                        {
                        }
                    }

                    string[] subdirs = Directory.GetDirectories(current);
                    for (int j = 0; j < subdirs.Length; j++)
                    {
                        pending.Push(subdirs[j]);
                    }
                }
                catch
                {
                }
            }
        }
    }
}
