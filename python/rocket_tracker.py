#!/usr/bin/env python3
"""
Rocket Tracker - measure a rocket's flight from a video.

Run:   python rocket_tracker.py               (then drag a video onto the window)
       python rocket_tracker.py video.mov 17  (open a video at frame 17)

Workflow
  1. Open a video (drag & drop, click the screen, or Ctrl+O).
  2. CALIBRATE (key 2): click both ends of something whose length you know
     (the rocket itself is ideal), type the length and unit.  Optional:
     without it every result is in pixels.
  3. ORIGIN (key 3): click the launch point.  Optional.
  4. TRACK (key 1): click the centre of the rocket in each frame it is
     visible.  The view jumps forward automatically.  Press T to auto-track.
  5. Read the Results and Graphs tabs.  File > Export report makes an HTML
     lab report with figure, tables and uncertainties.

Keys
  Space play/pause       Left/Right step 1 frame      Shift+Left/Right 10 frames
  Home/End first/last    1 track  2 calibrate  3 origin
  T auto-track           Right-click / Delete remove point on this frame
  Ctrl+Z undo            Ctrl+O open   Ctrl+S save session   Ctrl+E export
  Mouse wheel over the video steps through frames.
"""

from __future__ import annotations

import importlib
import importlib.util
import subprocess
import sys

# ----------------------------------------------------------------------
# Make sure the libraries are installed in THIS Python (fixes "No module
# named cv2" when VS Code uses a different Python than pip).
# ----------------------------------------------------------------------
REQUIRED = {"cv2": "opencv-python", "numpy": "numpy",
            "matplotlib": "matplotlib", "PIL": "pillow"}
OPTIONAL = {"tkinterdnd2": "tkinterdnd2"}


def _ensure_packages():
    missing = [p for m, p in REQUIRED.items() if importlib.util.find_spec(m) is None]
    if missing:
        print("Installing:", ", ".join(missing), "(one time only) ...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", *missing])
    for m, p in OPTIONAL.items():
        if importlib.util.find_spec(m) is None:
            try:
                print(f"Installing {p} for drag & drop (one time only) ...")
                subprocess.check_call([sys.executable, "-m", "pip", "install", p],
                                      stdout=subprocess.DEVNULL)
            except Exception:
                print(f"  could not install {p}; drag & drop disabled.")
    importlib.invalidate_caches()


_ensure_packages()

try:
    import tkinter as tk
    from tkinter import ttk, filedialog, messagebox, simpledialog
except ImportError:
    sys.exit("This Python has no tkinter.  Install Python from python.org "
             "(tkinter is included) and select it in VS Code.")

import json
import math
import os
from collections import OrderedDict

import cv2
import numpy as np
from PIL import Image, ImageTk
import matplotlib
matplotlib.use("TkAgg")
from matplotlib.figure import Figure
from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg

try:
    from tkinterdnd2 import DND_FILES, TkinterDnD
    BaseTk = TkinterDnD.Tk
    HAS_DND = True
except Exception:
    BaseTk = tk.Tk
    HAS_DND = False

from physics import (Calibration, RocketProps, Settings, analyze, UNITS,
                     round_sig, convert, G0)
import report

VIDEO_TYPES = (".mov", ".mp4", ".avi", ".mkv", ".m4v", ".wmv", ".webm")

# colours
BG, PANEL, CARD = "#14171b", "#1c2026", "#252a32"
FG, MUTED, LINE = "#e8eaed", "#9aa4b1", "#343a44"
ACCENT, OK, WARN, ERR = "#4ea1ff", "#5fd3b8", "#ffc061", "#ff7b8a"
C_POINT, C_CUR, C_FIT, C_DRAG, C_CAL, C_ORG = (
    "#ffd84d", "#ff4d6d", "#3ee0ff", "#ffa94d", "#ff5cf0", "#7dff7a")

MODE_HELP = {
    "track": "TRACK  ·  click the centre of the rocket  ·  right-click removes  ·  ←/→ step frames",
    "calibrate": "CALIBRATE  ·  click BOTH ends of an object of known length (e.g. the rocket)",
    "origin": "ORIGIN  ·  click the launch point (where the rocket starts)",
}


# ----------------------------------------------------------------------
# Video reading with a small frame cache
# ----------------------------------------------------------------------
class VideoSource:
    def __init__(self, path):
        self.path = path
        self.cap = cv2.VideoCapture(path)
        if not self.cap.isOpened():
            raise IOError(f"OpenCV could not open {path}")
        self.fps = self.cap.get(cv2.CAP_PROP_FPS) or 30.0
        self.n = int(self.cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
        self.cache = OrderedDict()
        self.next_idx = 0
        first = self.get(0)
        if first is None:
            raise IOError("The video opened but no frames could be read.")
        self.h, self.w = first.shape[:2]

    def get(self, i):
        i = int(max(0, min(i, self.n - 1)))
        if i in self.cache:
            self.cache.move_to_end(i)
            return self.cache[i]
        if i != self.next_idx:
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, i)
        ok, frame = self.cap.read()
        if not ok:
            if i > 0 and i == self.n - 1:          # frame count was too high
                self.n -= 1
                return self.get(i - 1)
            return None
        self.next_idx = i + 1
        self.cache[i] = frame
        if len(self.cache) > 60:
            self.cache.popitem(last=False)
        return frame

    def release(self):
        self.cap.release()


def find_video(path):
    """Accept a path even with quotes, other case, or no extension."""
    path = path.strip().strip('"').strip("'")
    if path.startswith("& "):
        path = path[2:].strip().strip("'").strip('"')
    if os.path.isfile(path):
        return path
    here = os.path.dirname(os.path.abspath(__file__))
    name = os.path.basename(path).lower()
    for folder in (os.getcwd(), here):
        for f in os.listdir(folder):
            if f.lower() == name or os.path.splitext(f)[0].lower() == name:
                return os.path.join(folder, f)
    return None


def _num(var, default=None):
    try:
        s = str(var.get()).strip().replace(",", ".")
        return float(s) if s else default
    except (ValueError, tk.TclError):
        return default


# ----------------------------------------------------------------------
# The application
# ----------------------------------------------------------------------
class RocketTrackerApp(BaseTk):
    def __init__(self, video=None, start_frame=0):
        super().__init__()
        self.title("Rocket Tracker")
        self.geometry("1500x900")
        self.minsize(1100, 680)
        self.configure(bg=BG)

        # --- state ---
        self.video: VideoSource | None = None
        self.frame_idx = 0
        self.points: dict[int, tuple[float, float]] = {}
        self.origin = None                    # (frame, x, y)
        self.calibration: Calibration | None = None
        self.cal_tmp: list = []
        self.cal_line = None                  # (p1, p2) drawn but not applied
        self.history: list = []
        self.analysis = None
        self.playing = False
        self.tracking = False
        self._after_analysis = None
        self._photo = None
        self._img_key = None
        self._view = (1.0, 0, 0)              # scale, offset x, offset y
        self._mouse = None
        self._graph_win = None

        # --- settings (tk variables) ---
        self.mode = tk.StringVar(value="track")
        self.unit_var = tk.StringVar(value="px")
        self.cal_len_var = tk.StringVar()
        self.cal_unit_var = tk.StringVar(value="cm")
        self.mass_var = tk.StringVar()
        self.diam_var = tk.StringVar()
        self.cd_var = tk.StringVar(value="0.75")
        self.sigma_var = tk.StringVar(value="2")
        self.gmode_var = tk.StringVar(value="auto")
        self.fps_var = tk.StringVar(value="")
        self.advance_var = tk.StringVar(value="1")
        self.speed_var = tk.StringVar(value="0.25×")
        self.loupe_var = tk.BooleanVar(value=True)
        self.fitpath_var = tk.BooleanVar(value=True)

        self._style()
        self._build_menu()
        self._build_ui()
        self._bind_keys()
        if HAS_DND:
            self.drop_target_register(DND_FILES)
            self.dnd_bind("<<Drop>>", self._on_drop)

        for v in (self.mass_var, self.diam_var, self.cd_var, self.sigma_var,
                  self.gmode_var, self.fps_var):
            v.trace_add("write", lambda *a: self.schedule_analysis())
        self.unit_var.trace_add("write", lambda *a: self.schedule_analysis(0))
        self.mode.trace_add("write", lambda *a: self._mode_changed())

        self.after(50, self.render)
        if video:
            self.after(100, lambda: self.open_video(video, start_frame))

    # ================================================================
    # Look & feel
    # ================================================================
    def _style(self):
        s = ttk.Style(self)
        s.theme_use("clam")
        base = ("Segoe UI", 10) if sys.platform == "win32" else ("Helvetica", 11)
        self.option_add("*Font", base)
        self.option_add("*TCombobox*Listbox.background", CARD)
        self.option_add("*TCombobox*Listbox.foreground", FG)
        self.option_add("*TCombobox*Listbox.selectBackground", ACCENT)
        s.configure(".", background=PANEL, foreground=FG, fieldbackground=CARD,
                    bordercolor=LINE, lightcolor=PANEL, darkcolor=PANEL,
                    troughcolor=CARD, insertcolor=FG, font=base)
        s.configure("TFrame", background=PANEL)
        s.configure("Bg.TFrame", background=BG)
        s.configure("Card.TFrame", background=CARD)
        s.configure("TLabel", background=PANEL, foreground=FG)
        s.configure("Muted.TLabel", foreground=MUTED)
        s.configure("Card.TLabel", background=CARD)
        s.configure("Head.TLabel", font=(base[0], base[1] + 1, "bold"))
        s.configure("Big.TLabel", font=(base[0], base[1] + 9, "bold"),
                    background=CARD)
        s.configure("Small.TLabel", font=(base[0], base[1] - 1),
                    foreground=MUTED, background=CARD)
        s.configure("Status.TLabel", background=BG, foreground=MUTED)
        s.configure("TButton", background=CARD, foreground=FG, padding=(10, 5),
                    borderwidth=1)
        s.map("TButton", background=[("active", "#323945"), ("pressed", ACCENT)])
        s.configure("Accent.TButton", background=ACCENT, foreground="#08111c")
        s.map("Accent.TButton", background=[("active", "#78b8ff")])
        s.configure("Mode.TRadiobutton", background=CARD, foreground=FG,
                    padding=(12, 6), indicatoron=False)
        s.map("Mode.TRadiobutton", background=[("selected", ACCENT), ("active", "#323945")],
              foreground=[("selected", "#08111c")])
        s.configure("TCheckbutton", background=PANEL, foreground=FG)
        s.map("TCheckbutton", background=[("active", PANEL)])
        s.configure("TEntry", fieldbackground=CARD, foreground=FG, padding=4)
        s.configure("TCombobox", fieldbackground=CARD, foreground=FG,
                    background=CARD, arrowcolor=FG, padding=3)
        s.map("TCombobox", fieldbackground=[("readonly", CARD)],
              foreground=[("readonly", FG)])
        s.configure("TSpinbox", fieldbackground=CARD, foreground=FG,
                    arrowcolor=FG, background=CARD)
        s.configure("TNotebook", background=PANEL, borderwidth=0)
        s.configure("TNotebook.Tab", background=CARD, foreground=MUTED,
                    padding=(14, 6))
        s.map("TNotebook.Tab", background=[("selected", PANEL)],
              foreground=[("selected", FG)])
        s.configure("TLabelframe", background=PANEL, bordercolor=LINE)
        s.configure("TLabelframe.Label", background=PANEL, foreground=ACCENT,
                    font=(base[0], base[1], "bold"))
        s.configure("Treeview", background=CARD, fieldbackground=CARD,
                    foreground=FG, rowheight=24, borderwidth=0)
        s.configure("Treeview.Heading", background=PANEL, foreground=MUTED,
                    relief="flat")
        s.map("Treeview", background=[("selected", "#2f4a6b")])
        s.configure("Horizontal.TScale", background=PANEL, troughcolor=CARD)
        s.configure("TPanedwindow", background=BG)
        s.configure("Vertical.TScrollbar", background=CARD, troughcolor=PANEL,
                    arrowcolor=MUTED)

    # ================================================================
    # Menus & layout
    # ================================================================
    def _build_menu(self):
        m = tk.Menu(self)
        f = tk.Menu(m, tearoff=0)
        f.add_command(label="Open video…", accelerator="Ctrl+O", command=self.ask_open)
        f.add_separator()
        f.add_command(label="Save session…", accelerator="Ctrl+S", command=self.save_session)
        f.add_command(label="Load session…", command=self.load_session)
        f.add_separator()
        f.add_command(label="Export report (HTML + figure + CSV)…",
                      accelerator="Ctrl+E", command=self.export_report)
        f.add_command(label="Export figure (PNG/PDF)…", command=self.export_figure)
        f.add_command(label="Export data (CSV)…", command=self.export_csv)
        f.add_command(label="Export annotated video (MP4)…", command=self.export_video)
        f.add_command(label="Save snapshot of this frame…", command=self.export_snapshot)
        f.add_separator()
        f.add_command(label="Quit", command=self.destroy)
        m.add_cascade(label="File", menu=f)
        e = tk.Menu(m, tearoff=0)
        e.add_command(label="Undo", accelerator="Ctrl+Z", command=self.undo)
        e.add_command(label="Delete point on this frame", accelerator="Del",
                      command=self.delete_current)
        e.add_command(label="Clear all points", command=self.clear_points)
        m.add_cascade(label="Edit", menu=e)
        v = tk.Menu(m, tearoff=0)
        v.add_checkbutton(label="Magnifier", variable=self.loupe_var,
                          command=self.draw_overlay)
        v.add_checkbutton(label="Show fitted path on video", variable=self.fitpath_var,
                          command=self.draw_overlay)
        v.add_command(label="Large graph window", command=self.open_graph_window)
        m.add_cascade(label="View", menu=v)
        h = tk.Menu(m, tearoff=0)
        h.add_command(label="How to use", command=self.show_help)
        m.add_cascade(label="Help", menu=h)
        self.config(menu=m)

    def _build_ui(self):
        # toolbar ------------------------------------------------------
        tb = ttk.Frame(self, padding=(10, 8))
        tb.pack(side="top", fill="x")
        ttk.Button(tb, text="📂  Open", command=self.ask_open).pack(side="left")
        ttk.Separator(tb, orient="vertical").pack(side="left", fill="y", padx=10)
        for val, txt in (("track", "1  Track"), ("calibrate", "2  Calibrate"),
                         ("origin", "3  Origin")):
            tk.Radiobutton(tb, text=txt, value=val, variable=self.mode,
                           indicatoron=False, bg=CARD, fg=FG, selectcolor=ACCENT,
                           activebackground="#323945", activeforeground=FG,
                           relief="flat", bd=0, padx=14, pady=5,
                           highlightthickness=0, cursor="hand2").pack(side="left", padx=1)
        ttk.Separator(tb, orient="vertical").pack(side="left", fill="y", padx=10)
        ttk.Button(tb, text="🎯 Auto-track (T)", command=self.auto_track).pack(side="left")
        ttk.Button(tb, text="↶ Undo", command=self.undo).pack(side="left", padx=4)
        ttk.Button(tb, text="📄  Export report", style="Accent.TButton",
                   command=self.export_report).pack(side="right")
        self.unit_box = ttk.Combobox(tb, textvariable=self.unit_var, width=5,
                                     state="readonly", values=["px"])
        self.unit_box.pack(side="right", padx=(4, 14))
        ttk.Label(tb, text="Units:").pack(side="right")

        # status bar ---------------------------------------------------
        sb = ttk.Frame(self, style="Bg.TFrame", padding=(10, 4))
        sb.pack(side="bottom", fill="x")
        self.status = ttk.Label(sb, text="", style="Status.TLabel")
        self.status.pack(side="left")
        self.hint = ttk.Label(sb, text=MODE_HELP["track"], style="Status.TLabel")
        self.hint.pack(side="right")

        # main split ---------------------------------------------------
        pw = ttk.PanedWindow(self, orient="horizontal")
        pw.pack(fill="both", expand=True)
        left = ttk.Frame(pw, style="Bg.TFrame")
        right = ttk.Frame(pw, padding=(8, 0, 8, 8))
        pw.add(left, weight=3)
        pw.add(right, weight=0)
        right.configure(width=500)

        self.canvas = tk.Canvas(left, bg="#0b0d10", highlightthickness=0,
                                cursor="crosshair")
        self.canvas.pack(fill="both", expand=True)
        self.canvas.bind("<Configure>", lambda e: self.render())
        self.canvas.bind("<Button-1>", self.on_click)
        self.canvas.bind("<Button-3>", self.on_right_click)
        self.canvas.bind("<Button-2>", self.on_right_click)
        self.canvas.bind("<Motion>", self.on_motion)
        self.canvas.bind("<Leave>", lambda e: self._set_mouse(None))
        self.canvas.bind("<MouseWheel>", self.on_wheel)
        self.canvas.bind("<Button-4>", lambda e: self.step(-1))
        self.canvas.bind("<Button-5>", lambda e: self.step(1))

        # transport
        tr = ttk.Frame(left, padding=(10, 6))
        tr.pack(fill="x")
        for txt, cmd in (("⏮", lambda: self.seek(0)), ("◀◀", lambda: self.step(-10)),
                         ("◀", lambda: self.step(-1))):
            ttk.Button(tr, text=txt, width=3, command=cmd).pack(side="left", padx=1)
        self.play_btn = ttk.Button(tr, text="▶", width=3, command=self.toggle_play)
        self.play_btn.pack(side="left", padx=1)
        for txt, cmd in (("▶", lambda: self.step(1)), ("▶▶", lambda: self.step(10)),
                         ("⏭", lambda: self.seek(10 ** 9))):
            ttk.Button(tr, text=txt if txt != "▶" else "▷", width=3,
                       command=cmd).pack(side="left", padx=1)
        self.slider = ttk.Scale(tr, from_=0, to=1, orient="horizontal",
                                command=self._on_slider)
        self.slider.pack(side="left", fill="x", expand=True, padx=10)
        self.time_lbl = ttk.Label(tr, text="—", width=24)
        self.time_lbl.pack(side="left")
        ttk.Combobox(tr, textvariable=self.speed_var, width=6, state="readonly",
                     values=["0.1×", "0.25×", "0.5×", "1×", "2×"]).pack(side="left")

        # right notebook ----------------------------------------------
        self.summary = ttk.Frame(right, style="Card.TFrame", padding=12)
        self.summary.pack(fill="x", pady=(0, 8))
        self.sum_big = ttk.Label(self.summary, text="—", style="Big.TLabel")
        self.sum_big.pack(anchor="w")
        self.sum_small = ttk.Label(self.summary, text="Open a video to begin",
                                   style="Small.TLabel", wraplength=380,
                                   justify="left")
        self.sum_small.pack(anchor="w")

        self.nb = ttk.Notebook(right)
        self.nb.pack(fill="both", expand=True)
        self._build_setup_tab()
        self._build_results_tab()
        self._build_points_tab()
        self._build_graph_tab()
        self.nb.bind("<<NotebookTabChanged>>", lambda e: self._refresh_graph())

    def _row(self, parent, r, label, widget, unit=None):
        ttk.Label(parent, text=label).grid(row=r, column=0, sticky="w", pady=3)
        widget.grid(row=r, column=1, sticky="ew", pady=3, padx=(8, 4))
        if unit:
            ttk.Label(parent, text=unit, style="Muted.TLabel").grid(row=r, column=2,
                                                                  sticky="w")

    def _build_setup_tab(self):
        tab = ttk.Frame(self.nb, padding=10)
        self.nb.add(tab, text="Setup")

        # calibration
        cf = ttk.Labelframe(tab, text="  Scale (pixels → real units)  ", padding=10)
        cf.pack(fill="x", pady=(0, 10))
        cf.columnconfigure(1, weight=1)
        self.cal_status = ttk.Label(cf, text="Not calibrated – results in pixels.",
                                    style="Muted.TLabel", wraplength=360)
        self.cal_status.grid(row=0, column=0, columnspan=3, sticky="w", pady=(0, 6))
        ttk.Button(cf, text="Draw line (key 2)",
                   command=lambda: self.mode.set("calibrate")).grid(
            row=1, column=0, sticky="w")
        e = ttk.Entry(cf, textvariable=self.cal_len_var, width=8)
        e.grid(row=1, column=1, sticky="ew", padx=6)
        e.bind("<Return>", lambda ev: self.apply_calibration())
        self.cal_entry = e
        ttk.Combobox(cf, textvariable=self.cal_unit_var, width=4, state="readonly",
                     values=list(UNITS)).grid(row=1, column=2)
        bf = ttk.Frame(cf)
        bf.grid(row=2, column=0, columnspan=3, sticky="ew", pady=(8, 0))
        ttk.Button(bf, text="Apply", style="Accent.TButton",
                   command=self.apply_calibration).pack(side="left")
        ttk.Button(bf, text="Use gravity", command=self.calibrate_from_gravity).pack(
            side="left", padx=6)
        ttk.Button(bf, text="Clear", command=self.clear_calibration).pack(side="left")

        # origin
        of = ttk.Labelframe(tab, text="  Origin (launch point)  ", padding=10)
        of.pack(fill="x", pady=(0, 10))
        self.org_status = ttk.Label(of, text="Not set – first tracked point is used.",
                                    style="Muted.TLabel", wraplength=360)
        self.org_status.pack(anchor="w", pady=(0, 6))
        bf = ttk.Frame(of)
        bf.pack(fill="x")
        ttk.Button(bf, text="Set origin (key 3)",
                   command=lambda: self.mode.set("origin")).pack(side="left")
        ttk.Button(bf, text="Clear", command=self.clear_origin).pack(side="left", padx=6)

        # rocket
        rf = ttk.Labelframe(tab, text="  Rocket (optional)  ", padding=10)
        rf.pack(fill="x", pady=(0, 10))
        rf.columnconfigure(1, weight=1)
        self._row(rf, 0, "Mass", ttk.Entry(rf, textvariable=self.mass_var, width=8), "g")
        self._row(rf, 1, "Body diameter", ttk.Entry(rf, textvariable=self.diam_var, width=8), "mm")
        self._row(rf, 2, "Drag coefficient Cd", ttk.Entry(rf, textvariable=self.cd_var, width=8))
        ttk.Label(rf, text="Mass gives energy, momentum and force. Mass + diameter "
                           "add an air-drag prediction.", style="Muted.TLabel",
                  wraplength=360).grid(row=3, column=0, columnspan=3, sticky="w",
                                       pady=(4, 0))

        # measurement
        mf = ttk.Labelframe(tab, text="  Measurement  ", padding=10)
        mf.pack(fill="x")
        mf.columnconfigure(1, weight=1)
        self._row(mf, 0, "Frame rate", ttk.Entry(mf, textvariable=self.fps_var, width=8),
                  "fps")
        self._row(mf, 1, "Click precision",
                  ttk.Spinbox(mf, textvariable=self.sigma_var, from_=0.5, to=20,
                              increment=0.5, width=6), "px (±1σ)")
        self._row(mf, 2, "Gravity",
                  ttk.Combobox(mf, textvariable=self.gmode_var, state="readonly",
                               width=8, values=["auto", "fixed", "fit"]),
                  "fixed = 9.81, fit = measure it")
        self._row(mf, 3, "After a click jump",
                  ttk.Spinbox(mf, textvariable=self.advance_var, from_=0, to=30,
                              width=6), "frames")

    def _build_results_tab(self):
        tab = ttk.Frame(self.nb, padding=6)
        self.nb.add(tab, text="Results")
        cols = ("value", "pm", "unit")
        t = ttk.Treeview(tab, columns=cols, show="tree headings", selectmode="browse")
        t.heading("#0", text="Quantity")
        t.heading("value", text="Value")
        t.heading("pm", text="± 1σ")
        t.heading("unit", text="Unit")
        t.column("#0", width=260, minwidth=200, stretch=True)
        t.column("value", width=82, minwidth=60, anchor="e", stretch=False)
        t.column("pm", width=66, minwidth=50, anchor="e", stretch=False)
        t.column("unit", width=56, minwidth=40, stretch=False)
        t.tag_configure("head", foreground=ACCENT, font=("Helvetica", 10, "bold"))
        t.tag_configure("sub", foreground=MUTED)
        sb = ttk.Scrollbar(tab, orient="vertical", command=t.yview)
        t.configure(yscrollcommand=sb.set)
        t.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        self.res_tree = t

    def _build_points_tab(self):
        tab = ttk.Frame(self.nb, padding=6)
        self.nb.add(tab, text="Points")
        cols = ("frame", "t", "x", "y")
        t = ttk.Treeview(tab, columns=cols, show="headings")
        for c, w in zip(cols, (60, 80, 90, 90)):
            t.heading(c, text=c)
            t.column(c, width=w, anchor="e")
        t.pack(fill="both", expand=True)
        t.bind("<<TreeviewSelect>>", self._on_point_select)
        t.bind("<Delete>", lambda e: self._delete_selected_point())
        t.bind("<BackSpace>", lambda e: self._delete_selected_point())
        bf = ttk.Frame(tab)
        bf.pack(fill="x", pady=(6, 0))
        ttk.Button(bf, text="Delete selected",
                   command=self._delete_selected_point).pack(side="left")
        ttk.Button(bf, text="Clear all", command=self.clear_points).pack(side="left", padx=6)
        self.pts_tree = t

    def _build_graph_tab(self):
        tab = ttk.Frame(self.nb, padding=4)
        self.nb.add(tab, text="Graphs")
        self.graph_tab = tab
        self.fig = Figure(figsize=(4.4, 5.6), dpi=90)
        self.fig_canvas = FigureCanvasTkAgg(self.fig, master=tab)
        self.fig_canvas.get_tk_widget().pack(fill="both", expand=True)
        ttk.Button(tab, text="Open large graph window",
                   command=self.open_graph_window).pack(fill="x", pady=(4, 0))
        self._graph_dirty = True

    def _bind_keys(self):
        b = self.bind
        b("<space>", lambda e: self._key(self.toggle_play))
        b("<Left>", lambda e: self._key(lambda: self.step(-1)))
        b("<Right>", lambda e: self._key(lambda: self.step(1)))
        b("<Shift-Left>", lambda e: self._key(lambda: self.step(-10)))
        b("<Shift-Right>", lambda e: self._key(lambda: self.step(10)))
        b("<Home>", lambda e: self._key(lambda: self.seek(0)))
        b("<End>", lambda e: self._key(lambda: self.seek(10 ** 9)))
        b("<Key-1>", lambda e: self._key(lambda: self.mode.set("track")))
        b("<Key-2>", lambda e: self._key(lambda: self.mode.set("calibrate")))
        b("<Key-3>", lambda e: self._key(lambda: self.mode.set("origin")))
        b("<t>", lambda e: self._key(self.auto_track))
        b("<Delete>", lambda e: self._key(self.delete_current))
        b("<Escape>", lambda e: self._escape())
        for mod in ("Control", "Command"):
            b(f"<{mod}-z>", lambda e: self.undo())
            b(f"<{mod}-o>", lambda e: self.ask_open())
            b(f"<{mod}-s>", lambda e: self.save_session())
            b(f"<{mod}-e>", lambda e: self.export_report())

    def _key(self, fn):
        w = self.focus_get()
        if isinstance(w, (tk.Entry, ttk.Entry, ttk.Combobox, ttk.Spinbox)):
            return
        fn()
        return "break"

    def _escape(self):
        self.tracking = False
        self.playing = False
        self.cal_tmp = []
        self.mode.set("track")
        self.draw_overlay()

    # ================================================================
    # Video handling
    # ================================================================
    def ask_open(self):
        p = filedialog.askopenfilename(
            title="Open rocket video",
            filetypes=[("Videos", " ".join(f"*{e} *{e.upper()}" for e in VIDEO_TYPES)),
                       ("All files", "*.*")])
        if p:
            self.open_video(p)

    def _on_drop(self, event):
        files = self.tk.splitlist(event.data)
        if not files:
            return
        f = files[0]
        if f.lower().endswith(".json"):
            self.load_session(f)
        else:
            self.open_video(f)

    def open_video(self, path, start_frame=0, keep_data=False):
        found = find_video(path)
        if not found:
            messagebox.showerror("Rocket Tracker", f"Can't find the file:\n{path}")
            return False
        try:
            v = VideoSource(found)
        except IOError as e:
            messagebox.showerror("Rocket Tracker",
                                 f"{e}\n\nTry:  python -m pip install --upgrade opencv-python")
            return False
        if self.video:
            self.video.release()
        self.video = v
        if not keep_data:
            self.points.clear()
            self.origin = None
            self.calibration = None
            self.cal_line = None
            self.cal_tmp = []
            self.history.clear()
            self._update_cal_ui()
            self._update_origin_ui()
        self.fps_var.set(f"{v.fps:.3f}".rstrip("0").rstrip("."))
        self.slider.configure(to=max(1, v.n - 1))
        self.title(f"Rocket Tracker — {os.path.basename(found)}")
        self.frame_idx = 0
        self.seek(start_frame)
        self.set_status(f"Loaded {os.path.basename(found)}  ·  {v.w}×{v.h}  ·  "
                        f"{v.fps:.2f} fps  ·  {v.n} frames")
        self.schedule_analysis(0)
        return True

    @property
    def fps(self):
        f = _num(self.fps_var)
        if f and f > 0:
            return f
        return self.video.fps if self.video else 30.0

    def seek(self, i):
        if not self.video:
            return
        self.frame_idx = int(max(0, min(i, self.video.n - 1)))
        self.slider.set(self.frame_idx)
        self.render()

    def step(self, d):
        self.playing = False
        self.play_btn.configure(text="▶")
        self.seek(self.frame_idx + d)

    def _on_slider(self, val):
        i = int(round(float(val)))
        if self.video and i != self.frame_idx:
            self.frame_idx = i
            self.render()

    def toggle_play(self):
        if not self.video:
            return
        self.playing = not self.playing
        self.play_btn.configure(text="⏸" if self.playing else "▶")
        if self.playing:
            if self.frame_idx >= self.video.n - 1:
                self.seek(0)
            self._play_tick()

    def _play_tick(self):
        if not self.playing or not self.video:
            return
        if self.frame_idx >= self.video.n - 1:
            self.playing = False
            self.play_btn.configure(text="▶")
            return
        self.seek(self.frame_idx + 1)
        sp = float(self.speed_var.get().rstrip("×"))
        self.after(max(1, int(1000 / (self.fps * sp))), self._play_tick)

    def on_wheel(self, e):
        self.step(-1 if e.delta > 0 else 1)

    # ================================================================
    # Drawing
    # ================================================================
    def render(self):
        c = self.canvas
        W, H = max(c.winfo_width(), 2), max(c.winfo_height(), 2)
        c.delete("all")
        if not self.video:
            self._draw_welcome(W, H)
            return
        frame = self.video.get(self.frame_idx)
        if frame is None:
            return
        h, w = frame.shape[:2]
        s = min(W / w, H / h)
        dw, dh = max(1, int(w * s)), max(1, int(h * s))
        ox, oy = (W - dw) // 2, (H - dh) // 2
        key = (self.frame_idx, dw, dh)
        if key != self._img_key:
            small = cv2.resize(frame, (dw, dh), interpolation=cv2.INTER_AREA
                               if s < 1 else cv2.INTER_LINEAR)
            self._photo = ImageTk.PhotoImage(Image.fromarray(
                cv2.cvtColor(small, cv2.COLOR_BGR2RGB)))
            self._img_key = key
        c.create_image(ox, oy, anchor="nw", image=self._photo)
        self._view = (s, ox, oy)
        t_rel = self.frame_idx / self.fps - (self.origin[0] / self.fps if self.origin else 0)
        self.time_lbl.configure(
            text=f"Frame {self.frame_idx}/{self.video.n - 1}   t = {t_rel:+.3f} s")
        self.draw_overlay()

    def _draw_welcome(self, W, H):
        c = self.canvas
        c.create_rectangle(40, 40, W - 40, H - 40, outline=LINE, dash=(8, 6), width=2)
        c.create_text(W / 2, H / 2 - 50, text="🚀", font=("Helvetica", 56), fill=FG)
        c.create_text(W / 2, H / 2 + 20, fill=FG, font=("Helvetica", 20, "bold"),
                      text="Drop a rocket video here" if HAS_DND else
                      "Click here to open a rocket video")
        c.create_text(W / 2, H / 2 + 56, fill=MUTED, font=("Helvetica", 12),
                      text=("or click anywhere / Ctrl+O to browse" if HAS_DND else
                            "or press Ctrl+O") + "   ·   MOV · MP4 · AVI · MKV")

    def img_to_canvas(self, x, y):
        s, ox, oy = self._view
        return ox + x * s, oy + y * s

    def canvas_to_img(self, cx, cy):
        s, ox, oy = self._view
        return (cx - ox) / s, (cy - oy) / s

    def _fit_to_img(self, xb, yb):
        """Analysis coordinates (base units, y up) -> image pixels."""
        a = self.analysis
        k = a.meta.get("px_per_unit", 1.0)
        org = self.origin or min((f, *p) for f, p in self.points.items())
        return org[1] + np.asarray(xb) * k, org[2] - np.asarray(yb) * k

    def draw_overlay(self):
        c = self.canvas
        c.delete("ov")
        if not self.video:
            return
        tc = self.img_to_canvas

        # predicted paths
        a = self.analysis
        if a is not None and a.ok and self.fitpath_var.get() and self.points:
            t_end = report._curve_end(a)
            tt = np.linspace(a.t0, t_end, 200)
            X, Y = self._fit_to_img(*a.curve(tt))
            pts = [v for xy in zip(X, Y) for v in tc(*xy)]
            if len(pts) >= 4:
                c.create_line(*pts, fill=C_FIT, width=2, dash=(6, 4), tags="ov")
            if a.drag is not None:
                X, Y = self._fit_to_img(a.drag["x"], a.drag["y"])
                pts = [v for xy in zip(X[::5], Y[::5]) for v in tc(*xy)]
                if len(pts) >= 4:
                    c.create_line(*pts, fill=C_DRAG, width=2, dash=(2, 4), tags="ov")

        # calibration
        def cal_line(p1, p2, label=None):
            a1, a2 = tc(*p1), tc(*p2)
            c.create_line(*a1, *a2, fill=C_CAL, width=2, tags="ov")
            ang = math.atan2(a2[1] - a1[1], a2[0] - a1[0]) + math.pi / 2
            for (px, py) in (a1, a2):
                dx, dy = 8 * math.cos(ang), 8 * math.sin(ang)
                c.create_line(px - dx, py - dy, px + dx, py + dy, fill=C_CAL,
                              width=2, tags="ov")
            if label:
                mx, my = (a1[0] + a2[0]) / 2, (a1[1] + a2[1]) / 2
                c.create_text(mx - 14, my, text=label, anchor="e", fill=C_CAL,
                              font=("Helvetica", 11, "bold"), tags="ov")

        if self.calibration:
            cal = self.calibration
            if cal.p1 != cal.p2 and getattr(cal, "source", "") != "gravity":
                cal_line(cal.p1, cal.p2, f"{cal.length:g} {cal.unit}")
        elif self.cal_line:
            cal_line(*self.cal_line, "? – type the length")
        for p in self.cal_tmp:
            x, y = tc(*p)
            c.create_oval(x - 4, y - 4, x + 4, y + 4, outline=C_CAL, width=2, tags="ov")

        # origin
        if self.origin:
            x, y = tc(self.origin[1], self.origin[2])
            c.create_line(x, y, x + 40, y, fill=C_ORG, width=2, arrow="last", tags="ov")
            c.create_line(x, y, x, y - 40, fill=C_ORG, width=2, arrow="last", tags="ov")
            c.create_text(x + 44, y, text="x", fill=C_ORG, anchor="w", tags="ov")
            c.create_text(x, y - 46, text="y", fill=C_ORG, anchor="s", tags="ov")
            c.create_oval(x - 4, y - 4, x + 4, y + 4, fill=C_ORG, outline="", tags="ov")

        # tracked points
        items = sorted(self.points.items())
        if len(items) >= 2:
            pts = [v for _, p in items for v in tc(*p)]
            c.create_line(*pts, fill=C_POINT, width=1, tags="ov")
        for f, (x, y) in items:
            cx, cy = tc(x, y)
            if f == self.frame_idx:
                c.create_oval(cx - 9, cy - 9, cx + 9, cy + 9, outline=C_CUR, width=2,
                              tags="ov")
                c.create_line(cx - 14, cy, cx + 14, cy, fill=C_CUR, tags="ov")
                c.create_line(cx, cy - 14, cx, cy + 14, fill=C_CUR, tags="ov")
            else:
                c.create_oval(cx - 4, cy - 4, cx + 4, cy + 4, fill=C_POINT,
                              outline="black", tags="ov")

        # velocity arrow from the fit at this frame
        if a is not None and a.ok and self.points:
            t_now = self.frame_idx / self.fps - (self.origin[0] / self.fps
                                                 if self.origin else min(self.points) / self.fps)
            if a.t[0] - 1e-9 <= t_now <= a.t[-1] + 1e-9:
                X, Y = self._fit_to_img(*a.curve(np.array([t_now])))
                vx, vy = a.velocity(np.array([t_now]))
                sp = math.hypot(vx[0], vy[0])
                if sp > 0:
                    x0, y0 = tc(X[0], Y[0])
                    L = 70
                    x1, y1 = x0 + L * vx[0] / sp, y0 - L * vy[0] / sp
                    c.create_line(x0, y0, x1, y1, fill=C_FIT, width=3, arrow="last",
                                  arrowshape=(12, 14, 5), tags="ov")
                    q = convert(type("Q", (), {"value": sp, "sigma": None,
                                               "kind": "speed"})(), self._lu())
                    c.create_text(x1 + 8, y1, anchor="w", fill=C_FIT,
                                  font=("Helvetica", 11, "bold"), tags="ov",
                                  text=f"{q[0]:.3g} {q[2]}")

        self._draw_loupe()

    def _set_mouse(self, pos):
        self._mouse = pos
        self.canvas.delete("loupe")
        self._draw_loupe()

    def on_motion(self, e):
        self._set_mouse((e.x, e.y))

    def _draw_loupe(self):
        c = self.canvas
        c.delete("loupe")
        if not (self.video and self._mouse and self.loupe_var.get()):
            return
        frame = self.video.get(self.frame_idx)
        mx, my = self._mouse
        ix, iy = self.canvas_to_img(mx, my)
        h, w = frame.shape[:2]
        if not (0 <= ix < w and 0 <= iy < h):
            return
        r, size = 24, 192
        x0, y0 = int(round(ix)) - r, int(round(iy)) - r
        pad = cv2.copyMakeBorder(frame, r, r, r, r, cv2.BORDER_CONSTANT, value=0)
        crop = pad[y0 + r:y0 + 3 * r + 1, x0 + r:x0 + 3 * r + 1]
        zoom = cv2.resize(crop, (size, size), interpolation=cv2.INTER_NEAREST)
        self._loupe_img = ImageTk.PhotoImage(Image.fromarray(
            cv2.cvtColor(zoom, cv2.COLOR_BGR2RGB)))
        W = c.winfo_width()
        lx = 12 if mx > W - size - 40 else W - size - 12
        ly = 12 if my > size + 40 else c.winfo_height() - size - 12
        c.create_image(lx, ly, anchor="nw", image=self._loupe_img, tags="loupe")
        cxm, cym = lx + size / 2, ly + size / 2
        c.create_line(cxm - 20, cym, cxm - 5, cym, fill=C_CUR, width=2, tags="loupe")
        c.create_line(cxm + 5, cym, cxm + 20, cym, fill=C_CUR, width=2, tags="loupe")
        c.create_line(cxm, cym - 20, cxm, cym - 5, fill=C_CUR, width=2, tags="loupe")
        c.create_line(cxm, cym + 5, cxm, cym + 20, fill=C_CUR, width=2, tags="loupe")
        c.create_rectangle(lx, ly, lx + size, ly + size, outline=FG, width=2, tags="loupe")
        c.create_text(lx + 6, ly + size - 6, anchor="sw", fill=FG, tags="loupe",
                      font=("Helvetica", 9, "bold"), text=f"{ix:.0f}, {iy:.0f} px  ×8")

    # ================================================================
    # Clicking
    # ================================================================
    def _push_history(self):
        self.history.append((dict(self.points), self.origin, self.calibration,
                             self.cal_line))
        self.history = self.history[-200:]

    def undo(self):
        if not self.history:
            self.set_status("Nothing to undo.")
            return
        self.points, self.origin, self.calibration, self.cal_line = self.history.pop()
        self._update_cal_ui()
        self._update_origin_ui()
        self.schedule_analysis(0)
        self.draw_overlay()
        self.set_status("Undone.")

    def on_click(self, e):
        if not self.video:
            self.ask_open()
            return
        self.canvas.focus_set()
        x, y = self.canvas_to_img(e.x, e.y)
        if not (0 <= x < self.video.w and 0 <= y < self.video.h):
            return
        mode = self.mode.get()
        if mode == "calibrate":
            self.cal_tmp.append((x, y))
            if len(self.cal_tmp) == 2:
                self._push_history()
                self.cal_line = tuple(self.cal_tmp)
                self.cal_tmp = []
                self.calibration = None
                self.mode.set("track")
                L = math.dist(*self.cal_line)
                if _num(self.cal_len_var):
                    self.apply_calibration()
                else:
                    self.nb.select(0)
                    self.cal_entry.focus_set()
                    self.set_status(f"Line is {L:.1f} px long. Type its real length "
                                    "in the Setup tab and press Enter.")
            else:
                self.set_status("Now click the other end.")
            self.draw_overlay()
        elif mode == "origin":
            self._push_history()
            self.origin = (self.frame_idx, x, y)
            self._update_origin_ui()
            self.mode.set("track")
            self.set_status(f"Origin set at frame {self.frame_idx}. "
                            "Now track the rocket after launch.")
            self.schedule_analysis(0)
            self.render()
        else:
            self._push_history()
            self.points[self.frame_idx] = (x, y)
            self.set_status(f"Point saved at frame {self.frame_idx} "
                            f"({len(self.points)} points).")
            self.schedule_analysis()
            adv = int(_num(self.advance_var, 0) or 0)
            if adv > 0 and self.frame_idx + adv < self.video.n:
                self.seek(self.frame_idx + adv)
            else:
                self.draw_overlay()

    def on_right_click(self, e):
        self.delete_current()

    def delete_current(self):
        if self.frame_idx in self.points:
            self._push_history()
            del self.points[self.frame_idx]
            self.schedule_analysis(0)
            self.draw_overlay()
            self.set_status(f"Removed point on frame {self.frame_idx}.")

    def clear_points(self):
        if self.points and messagebox.askyesno("Rocket Tracker", "Delete all tracked points?"):
            self._push_history()
            self.points.clear()
            self.schedule_analysis(0)
            self.draw_overlay()

    def _mode_changed(self):
        self.cal_tmp = []
        m = self.mode.get()
        self.hint.configure(text=MODE_HELP[m])
        self.draw_overlay()

    # ================================================================
    # Calibration & origin
    # ================================================================
    def apply_calibration(self):
        L = _num(self.cal_len_var)
        if not self.cal_line:
            self.set_status("First draw the calibration line: press 2 and click both ends.")
            self.mode.set("calibrate")
            return
        if not L or L <= 0:
            self.set_status("Type the real length of the line (a positive number).")
            self.cal_entry.focus_set()
            return
        self.calibration = Calibration(self.cal_line[0], self.cal_line[1], L,
                                       self.cal_unit_var.get())
        self.cal_line = None
        self._update_cal_ui()
        self.unit_var.set("m" if self.cal_unit_var.get() in ("m", "cm", "mm") else "ft")
        self.canvas.focus_set()
        self.set_status("Calibrated. Results are now in real units.")
        self.schedule_analysis(0)
        self.draw_overlay()

    def calibrate_from_gravity(self):
        """Use the known value of g as the ruler: a falling object in the
        video drops 1/2 g t^2, so the fitted acceleration in px/s^2 gives the
        scale."""
        pts = [(f, *p) for f, p in self.points.items()]
        if len(pts) < 5:
            messagebox.showinfo("Rocket Tracker",
                                "Track at least 5 points of free flight first.\n\n"
                                "This method uses gravity as the ruler, so it needs a "
                                "long, well-curved part of the flight.")
            return
        st = Settings(fps=self.fps, sigma_px=_num(self.sigma_var, 2.0), gravity_mode="fit")
        a = analyze(pts, self.origin, None, st, output="px")
        g = a.results.get("Measured gravity g")
        if not g or g.value <= 0 or not g.sigma or g.sigma / g.value > 0.25:
            messagebox.showwarning("Rocket Tracker",
                                   "The path is not curved enough to measure gravity "
                                   "reliably. Use a calibration line instead.")
            return
        m_per_px = G0 / g.value
        cal = Calibration((0.0, 0.0), (0.0, 1000.0), 1000 * m_per_px, "m")
        cal.source = "gravity"
        cal.rel_override = g.sigma / g.value
        self._push_history()
        self.calibration = cal
        self.gmode_var.set("fixed")
        self._update_cal_ui()
        self.unit_var.set("m")
        self.schedule_analysis(0)

    def clear_calibration(self):
        self._push_history()
        self.calibration = None
        self.cal_line = None
        self._update_cal_ui()
        self.schedule_analysis(0)
        self.draw_overlay()

    def _update_cal_ui(self):
        cal = self.calibration
        if cal:
            mm = cal.m_per_px * 1000
            rel = cal.rel_uncertainty(_num(self.sigma_var, 2.0))
            src = (" (from gravity)" if getattr(cal, "source", "") == "gravity"
                   else f" ({cal.length:g} {cal.unit} = {cal.length_px:.1f} px)")
            v, s = round_sig(mm, mm * rel)
            self.cal_status.configure(
                text=f"✔ 1 px = {v} ± {s} mm{src}", foreground=OK)
            self.unit_box.configure(values=["px", "mm", "cm", "m", "in", "ft"])
        else:
            self.cal_status.configure(text="Not calibrated – results in pixels.",
                                      foreground=MUTED)
            self.unit_box.configure(values=["px"])
            self.unit_var.set("px")

    def clear_origin(self):
        self._push_history()
        self.origin = None
        self._update_origin_ui()
        self.schedule_analysis(0)
        self.render()

    def _update_origin_ui(self):
        if self.origin:
            f, x, y = self.origin
            self.org_status.configure(text=f"✔ Frame {f} at ({x:.0f}, {y:.0f}) px. "
                                           "Time t = 0 at this frame.", foreground=OK)
        else:
            self.org_status.configure(text="Not set – first tracked point is used.",
                                      foreground=MUTED)

    # ================================================================
    # Auto-tracking (template matching)
    # ================================================================
    def auto_track(self):
        if self.tracking:
            self.tracking = False
            return
        if not self.video:
            return
        if self.frame_idx not in self.points:
            self.set_status("Click the rocket on this frame first, then press T.")
            return
        x, y = self.points[self.frame_idx]
        R = max(12, int(min(self.video.w, self.video.h) * 0.025))
        gray = cv2.cvtColor(self.video.get(self.frame_idx), cv2.COLOR_BGR2GRAY)
        tpl = self._patch(gray, x, y, R)
        if tpl is None:
            self.set_status("Too close to the edge to auto-track.")
            return
        prev = [f for f in self.points if f < self.frame_idx]
        v = (0.0, 0.0)
        if prev:
            pf = max(prev)
            px, py = self.points[pf]
            n = self.frame_idx - pf
            v = ((x - px) / n, (y - py) / n)
        self._push_history()
        self.tracking = True
        self._trk = dict(f=self.frame_idx, x=x, y=y, v=v, tpl=tpl, R=R, n=0)
        self.set_status("Auto-tracking…  (Esc or T to stop)")
        self._track_step()

    @staticmethod
    def _patch(gray, x, y, R):
        x, y = int(round(x)), int(round(y))
        if x - R < 0 or y - R < 0 or x + R + 1 > gray.shape[1] or y + R + 1 > gray.shape[0]:
            return None
        return gray[y - R:y + R + 1, x - R:x + R + 1].copy()

    def _track_step(self):
        s = self._trk
        f = s["f"] + 1
        if not self.tracking or f >= self.video.n:
            return self._track_done("Reached the end of the video.")
        frame = self.video.get(f)
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        R = s["R"]
        px, py = s["x"] + s["v"][0], s["y"] + s["v"][1]
        S = int(3 * R + math.hypot(*s["v"]) * 0.5)
        x0, y0 = int(max(0, px - S)), int(max(0, py - S))
        x1, y1 = int(min(gray.shape[1], px + S + 1)), int(min(gray.shape[0], py + S + 1))
        region = gray[y0:y1, x0:x1]
        if region.shape[0] <= 2 * R + 1 or region.shape[1] <= 2 * R + 1:
            return self._track_done(f"Rocket left the picture at frame {f}.")
        res = cv2.matchTemplate(region, s["tpl"], cv2.TM_CCOEFF_NORMED)
        _, score, _, loc = cv2.minMaxLoc(res)
        if score < 0.5:
            return self._track_done(f"Lost the rocket at frame {f} "
                                    f"(match {score:.2f}). Click it by hand.")
        nx, ny = x0 + loc[0] + R, y0 + loc[1] + R
        s["v"] = (nx - s["x"], ny - s["y"])
        s["x"], s["y"], s["f"] = nx, ny, f
        s["n"] += 1
        new_tpl = self._patch(gray, nx, ny, R)
        if new_tpl is None:
            self.points[f] = (nx, ny)
            return self._track_done(f"Rocket reached the edge at frame {f}.")
        s["tpl"] = new_tpl
        self.points[f] = (float(nx), float(ny))
        self.seek(f)
        self.schedule_analysis()
        self.after(10, self._track_step)

    def _track_done(self, msg):
        self.tracking = False
        self.set_status(f"Auto-track added {self._trk['n']} points. {msg}")
        self.schedule_analysis(0)

    # ================================================================
    # Analysis & results
    # ================================================================
    def _lu(self):
        u = self.unit_var.get()
        return u if (self.calibration and u != "px") else "px"

    def _settings(self):
        return Settings(fps=self.fps, sigma_px=_num(self.sigma_var, 2.0) or 2.0,
                        gravity_mode=self.gmode_var.get() or "auto", g=G0,
                        mc_samples=2000)

    def _rocket(self):
        m, d = _num(self.mass_var), _num(self.diam_var)
        return RocketProps(mass_kg=m / 1000 if m else None,
                           diameter_m=d / 1000 if d else None,
                           cd=_num(self.cd_var, 0.75) or 0.75)

    def schedule_analysis(self, delay=150):
        if self._after_analysis:
            self.after_cancel(self._after_analysis)
        self._after_analysis = self.after(delay, self.run_analysis)

    def run_analysis(self):
        self._after_analysis = None
        if self.calibration:
            self._update_cal_ui()
        pts = [(f, x, y) for f, (x, y) in self.points.items()]
        out = "m" if self._lu() != "px" else "px"
        try:
            self.analysis = analyze(pts, self.origin, self.calibration,
                                    self._settings(), self._rocket(), out)
        except Exception as e:                     # never crash the GUI
            self.analysis = None
            self.set_status(f"Analysis error: {e}")
        self._update_results()
        self._update_points()
        self._graph_dirty = True
        self._refresh_graph()
        self.draw_overlay()

    def _extra_rows(self):
        rows = []
        cal = self.calibration
        sig = _num(self.sigma_var, 2.0)
        if cal:
            mm = cal.m_per_px * 1000
            v, s = round_sig(mm, mm * cal.rel_uncertainty(sig))
            rows.append(("Scale", (v, s, "mm/px", "")))
        a = self.analysis
        if a is not None and a.ok:
            rows.append(("Points fitted", (str(a.n_points), "", "", "")))
            rows.append(("RMS fit residual", (f"{a.residual_rms_px:.2f}", "", "px", "")))
            if a.chi2_red is not None:
                rows.append(("Reduced χ²", (f"{a.chi2_red:.2f}", "", "",
                                            "≈1 means click precision is right")))
            s_eff = a.meta.get("sigma_eff_px", sig)
            if s_eff > sig * 1.01:
                rows.append(("Click scatter used", (f"{s_eff:.1f}", "", "px",
                                                    "scaled up by √χ²")))
        return rows

    def _update_results(self):
        t = self.res_tree
        t.delete(*t.get_children())
        a = self.analysis
        lu = self._lu()
        if a is None or not a.ok:
            msg = a.message if a else "No analysis."
            self.sum_big.configure(text="—")
            self.sum_small.configure(text=msg if self.video else "Open a video to begin")
            t.insert("", "end", text=msg, tags=("sub",))
            return

        sections = [
            ("Measurement", ["Scale", "Points fitted", "Time span tracked",
                             "RMS fit residual", "Reduced χ²", "Click scatter used"]),
            ("Motion", ["Launch speed", "Launch angle (from horizontal)", "Speed at first point", "Horizontal velocity",
                        "Vertical velocity", "Flight angle (from horizontal)",
                        "Tilt from vertical", "Average speed (first->last)",
                        "Max height seen", "Measured gravity g", "g error vs 9.81"]),
            ("Predictions", ["Predicted max height (no drag)", "Time to max height",
                             "Predicted landing time (no drag)", "Predicted range (no drag)",
                             "Predicted max height (with drag)", "Predicted range (with drag)",
                             "Predicted landing time (with drag)", "Terminal velocity"]),
            ("Energy & force", ["Kinetic energy (1/2 m v^2)", "Momentum p = m v",
                                "Potential energy at max height (m g h)",
                                "Avg launch force (lower bound)"]),
        ]
        rows = report.result_rows(a, lu, self._extra_rows())
        # attach the km/h / mph sub-rows to their parent
        table, last = {}, None
        for r in rows:
            if r[0]:
                table[r[0]] = [r]
                last = r[0]
            elif last:
                table[last].append(r)
        for head, names in sections:
            present = [n for n in names if n in table]
            if not present:
                continue
            t.insert("", "end", text=head.upper(), tags=("head",), open=True)
            for n in present:
                for i, (name, v, s, u, note) in enumerate(table[n]):
                    t.insert("", "end", text=("   " + name) if i == 0 else "",
                             values=(v, s, u), tags=() if i == 0 else ("sub",))

        q = a.results.get("Launch speed") or a.results.get("Speed at first point")
        v, s, lab = convert(q, lu)
        vs, ss = round_sig(v, s)
        self.sum_big.configure(text=f"{vs} ± {ss} {lab}" if ss else f"{vs} {lab}")
        lines = ["Launch speed (extrapolated to the origin frame)" if "Launch speed" in a.results
                 else "Speed at the first tracked point"]
        apo = a.results.get("Predicted max height (no drag)")
        if apo is not None and np.isfinite(apo.value):
            v, s, lab = convert(apo, lu)
            vs, ss = round_sig(v, s)
            lines.append(f"Predicted max height {vs} ± {ss} {lab}")
        ang = (a.results.get("Launch angle (from horizontal)")
               or a.results.get("Flight angle (from horizontal)"))
        lines.append(f"Angle {ang.value:.1f}° · {a.n_points} points · "
                     f"{'calibrated' if self.calibration else 'pixels only'}")
        self.sum_small.configure(text="\n".join(lines))

    def _update_points(self):
        t = self.pts_tree
        t.delete(*t.get_children())
        a = self.analysis
        lu = self._lu()
        f = 1.0 if lu == "px" else 1 / UNITS[lu]
        for c, lab in zip(("x", "y"), ("x", "y")):
            t.heading(c, text=f"{lab} ({lu})")
        t.heading("t", text="t (s)")
        for i, (fr, (x, y)) in enumerate(sorted(self.points.items())):
            if a is not None and a.ok and i < len(a.t):
                vals = (fr, f"{a.t[i]:.4f}", f"{a.x[i] * f:.4g}", f"{a.y[i] * f:.4g}")
            else:
                vals = (fr, "", f"{x:.1f}", f"{y:.1f}")
            t.insert("", "end", iid=str(fr), values=vals)

    def _on_point_select(self, e):
        sel = self.pts_tree.selection()
        if sel:
            self.seek(int(sel[0]))

    def _delete_selected_point(self):
        sel = self.pts_tree.selection()
        if sel:
            self._push_history()
            for s in sel:
                self.points.pop(int(s), None)
            self.schedule_analysis(0)
            self.draw_overlay()

    def _refresh_graph(self):
        visible = self.nb.index("current") == 3
        if self._graph_dirty and visible:
            report.draw_figure(self.fig, self.analysis, self._lu(), "dark")
            self.fig_canvas.draw_idle()
            self._graph_dirty = False
        if self._graph_win is not None and self._graph_win.winfo_exists():
            report.draw_figure(self._graph_fig, self.analysis, self._lu(), "dark",
                               self._title_text())
            self._graph_cv.draw_idle()

    def open_graph_window(self):
        if self._graph_win is not None and self._graph_win.winfo_exists():
            self._graph_win.lift()
            return
        w = tk.Toplevel(self)
        w.title("Rocket Tracker — graphs")
        w.geometry("1100x820")
        w.configure(bg=BG)
        self._graph_fig = Figure(figsize=(11, 8), dpi=100)
        self._graph_cv = FigureCanvasTkAgg(self._graph_fig, master=w)
        self._graph_cv.get_tk_widget().pack(fill="both", expand=True)
        self._graph_win = w
        self._refresh_graph()

    def _title_text(self):
        name = os.path.basename(self.video.path) if self.video else ""
        return f"Rocket flight analysis — {name}"

    # ================================================================
    # Saving & exporting
    # ================================================================
    def _need_analysis(self):
        if self.analysis is None or not self.analysis.ok:
            messagebox.showinfo("Rocket Tracker",
                                "Track the rocket in at least 2 frames first.")
            return False
        return True

    def _default_stem(self):
        if not self.video:
            return "rocket"
        return os.path.splitext(os.path.basename(self.video.path))[0]

    def _session_dict(self):
        return {
            "app": "Rocket Tracker", "version": 2,
            "video": os.path.abspath(self.video.path) if self.video else None,
            "points": [[f, x, y] for f, (x, y) in sorted(self.points.items())],
            "origin": list(self.origin) if self.origin else None,
            "calibration": (dict(self.calibration.to_dict(),
                                 source=getattr(self.calibration, "source", "line"),
                                 rel_override=getattr(self.calibration, "rel_override", None))
                            if self.calibration else None),
            "settings": {k: v.get() for k, v in (
                ("fps", self.fps_var), ("sigma_px", self.sigma_var),
                ("gravity", self.gmode_var), ("mass_g", self.mass_var),
                ("diameter_mm", self.diam_var), ("cd", self.cd_var),
                ("unit", self.unit_var), ("cal_len", self.cal_len_var),
                ("cal_unit", self.cal_unit_var))},
            "frame": self.frame_idx,
        }

    def save_session(self, path=None):
        if not self.video:
            return
        path = path or filedialog.asksaveasfilename(
            title="Save session", defaultextension=".json",
            initialfile=self._default_stem() + "_session.json",
            filetypes=[("Session", "*.json")])
        if not path:
            return
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(self._session_dict(), fh, indent=2)
        self.set_status(f"Session saved to {path}")

    def load_session(self, path=None):
        path = path or filedialog.askopenfilename(title="Load session",
                                                  filetypes=[("Session", "*.json")])
        if not path:
            return
        with open(path, encoding="utf-8") as fh:
            d = json.load(fh)
        vid = d.get("video")
        if not vid or not os.path.isfile(vid):
            cand = os.path.join(os.path.dirname(path), os.path.basename(vid or ""))
            vid = cand if os.path.isfile(cand) else filedialog.askopenfilename(
                title="Where is the video for this session?")
        if not vid or not self.open_video(vid):
            return
        self.points = {int(f): (x, y) for f, x, y in d.get("points", [])}
        self.origin = tuple(d["origin"]) if d.get("origin") else None
        c = d.get("calibration")
        if c:
            self.calibration = Calibration.from_dict(c)
            if c.get("source") == "gravity":
                self.calibration.source = "gravity"
                self.calibration.rel_override = c.get("rel_override")
        s = d.get("settings", {})
        for key, var in (("fps", self.fps_var), ("sigma_px", self.sigma_var),
                         ("gravity", self.gmode_var), ("mass_g", self.mass_var),
                         ("diameter_mm", self.diam_var), ("cd", self.cd_var),
                         ("cal_len", self.cal_len_var), ("cal_unit", self.cal_unit_var)):
            if key in s:
                var.set(s[key])
        self._update_cal_ui()
        self._update_origin_ui()
        if "unit" in s and self.calibration:
            self.unit_var.set(s["unit"])
        self.seek(d.get("frame", 0))
        self.schedule_analysis(0)
        self.set_status(f"Session loaded: {len(self.points)} points.")

    def export_csv(self, path=None):
        if not self._need_analysis():
            return
        path = path or filedialog.asksaveasfilename(
            title="Export data", defaultextension=".csv",
            initialfile=self._default_stem() + "_data.csv", filetypes=[("CSV", "*.csv")])
        if not path:
            return
        pts = [(f, x, y) for f, (x, y) in self.points.items()]
        hdr = [f"Rocket Tracker data for {self.video.path}",
               f"fps={self.fps}  click_sigma_px={_num(self.sigma_var, 2)}  "
               f"fit={self.analysis.mode}",
               f"origin={self.origin}  calibration_m_per_px="
               f"{self.calibration.m_per_px if self.calibration else None}"]
        report.save_csv(path, self.analysis, pts, self._lu(), hdr)
        self.set_status(f"Data saved to {path}")
        return path

    def export_figure(self, path=None):
        if not self._need_analysis():
            return
        path = path or filedialog.asksaveasfilename(
            title="Export figure", defaultextension=".png",
            initialfile=self._default_stem() + "_figure.png",
            filetypes=[("PNG image", "*.png"), ("PDF (vector)", "*.pdf"),
                       ("SVG (vector)", "*.svg")])
        if not path:
            return
        report.save_figure(path, self.analysis, self._lu(), self._title_text())
        self.set_status(f"Figure saved to {path}")
        return path

    def export_report(self, path=None, title=None):
        if not self._need_analysis():
            return
        if path is None:
            title = simpledialog.askstring("Report title", "Title for the report:",
                                           initialvalue="Rocket Flight Analysis",
                                           parent=self)
            if title is None:
                return
            path = filedialog.asksaveasfilename(
                title="Save report", defaultextension=".html",
                initialfile=self._default_stem() + "_report.html",
                filetypes=[("Web page", "*.html")])
            if not path:
                return
        stem = os.path.splitext(path)[0]
        a = self.analysis
        cal = self.calibration
        sig = _num(self.sigma_var, 2.0)
        if cal and getattr(cal, "source", "") == "gravity":
            cal_txt = ("The length scale was found from the known value of "
                       f"gravity (1 px = {cal.m_per_px * 1000:.4g} mm).")
        elif cal:
            cal_txt = (f"The length scale was calibrated from a reference of "
                       f"{cal.length:g} {cal.unit} spanning {cal.length_px:.1f} px, "
                       f"giving 1 px = {cal.m_per_px * 1000:.4g} mm "
                       f"(±{cal.rel_uncertainty(sig) * 100:.1f} %).")
        else:
            cal_txt = "No length calibration was used; lengths are in pixels."
        org = (f"the launch point marked in frame {self.origin[0]}" if self.origin
               else "the first tracked point")
        rk = self._rocket()
        rk_txt = ""
        if rk.mass_kg:
            rk_txt = f"Rocket mass {rk.mass_kg * 1000:g} g"
            if rk.diameter_m:
                rk_txt += (f", diameter {rk.diameter_m * 1000:g} mm, drag coefficient "
                           f"Cd = {rk.cd:g}; the drag model integrates "
                           "m dv/dt = −½ρC_dA|v|v − mg with RK4")
            rk_txt += "."
        ctx = dict(video=os.path.basename(self.video.path), fps=self.fps,
                   size=f"{self.video.w}×{self.video.h}", frames=self.video.n,
                   calibration=cal_txt, origin=org, sigma_px=sig, mc=2000,
                   unit=self._lu(), rocket=rk_txt, seed=12345, title=title,
                   points=[(f, x, y) for f, (x, y) in self.points.items()],
                   extra_rows=self._extra_rows())
        report.html_report(path, a, ctx)
        report.save_figure(stem + "_figure.png", a, self._lu(), title)
        report.save_figure(stem + "_figure.pdf", a, self._lu(), title)
        self.export_csv(stem + "_data.csv")
        self.save_session(stem + "_session.json")
        self.set_status(f"Report saved: {path} (+ figure PNG/PDF, CSV, session)")
        if messagebox.askyesno("Rocket Tracker", "Report saved. Open it now?"):
            import webbrowser
            webbrowser.open("file://" + os.path.abspath(path))
        return path

    def _annotate(self, frame, idx, scale=1.0):
        """Draw trail, fit and HUD onto a full-resolution frame (for export)."""
        img = frame.copy()
        h, w = img.shape[:2]
        th = max(1, int(round(w / 640)))
        a = self.analysis
        if a is not None and a.ok and self.fitpath_var.get():
            tt = np.linspace(a.t0, report._curve_end(a), 200)
            X, Y = self._fit_to_img(*a.curve(tt))
            pts = np.stack([X, Y], 1).astype(np.int32)
            cv2.polylines(img, [pts], False, (255, 224, 62), th, cv2.LINE_AA)
        items = sorted((f, p) for f, p in self.points.items() if f <= idx)
        for i, (f, (x, y)) in enumerate(items):
            if i:
                p0 = items[i - 1][1]
                cv2.line(img, (int(p0[0]), int(p0[1])), (int(x), int(y)),
                         (77, 216, 255), th, cv2.LINE_AA)
            r = 6 * th if f == idx else 3 * th
            col = (109, 77, 255) if f == idx else (77, 216, 255)
            cv2.circle(img, (int(x), int(y)), r, col, -1, cv2.LINE_AA)
        if self.origin:
            cv2.drawMarker(img, (int(self.origin[1]), int(self.origin[2])),
                           (122, 255, 125), cv2.MARKER_CROSS, 20 * th, 2 * th)
        t0 = self.origin[0] / self.fps if self.origin else (min(self.points) / self.fps
                                                             if self.points else 0)
        t = idx / self.fps - t0
        lines = [f"t = {t:+.3f} s   frame {idx}"]
        if a is not None and a.ok and a.t[0] <= t <= report._curve_end(a):
            lu = self._lu()
            vx, vy = a.velocity(np.array([t]))
            X, Y = a.curve(np.array([t]))
            f = 1.0 if lu == "px" else 1 / UNITS[lu]
            lines.append(f"speed {math.hypot(vx[0], vy[0]) * f:.3g} {lu}/s")
            lines.append(f"height {Y[0] * f:.3g} {lu}")
        fs = 0.6 * th
        cv2.rectangle(img, (0, 0), (int(330 * th), int((len(lines) * 26 + 14) * th)),
                      (20, 20, 20), -1)
        for i, ln in enumerate(lines):
            cv2.putText(img, ln, (10 * th, int((28 + 26 * i) * th)),
                        cv2.FONT_HERSHEY_SIMPLEX, fs, (255, 255, 255), th, cv2.LINE_AA)
        return img

    def export_video(self, path=None):
        if not self.video:
            return
        path = path or filedialog.asksaveasfilename(
            title="Export annotated video", defaultextension=".mp4",
            initialfile=self._default_stem() + "_annotated.mp4",
            filetypes=[("MP4 video", "*.mp4")])
        if not path:
            return
        v = self.video
        out = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"mp4v"), v.fps, (v.w, v.h))
        for i in range(v.n):
            fr = v.get(i)
            if fr is None:
                break
            out.write(self._annotate(fr, i))
            if i % 5 == 0:
                self.set_status(f"Exporting video… {100 * i // max(1, v.n - 1)} %")
                self.update()
        out.release()
        self.set_status(f"Annotated video saved to {path}")
        return path

    def export_snapshot(self, path=None):
        if not self.video:
            return
        path = path or filedialog.asksaveasfilename(
            title="Save snapshot", defaultextension=".png",
            initialfile=f"{self._default_stem()}_frame{self.frame_idx}.png",
            filetypes=[("PNG", "*.png")])
        if path:
            cv2.imwrite(path, self._annotate(self.video.get(self.frame_idx),
                                             self.frame_idx))
            self.set_status(f"Snapshot saved to {path}")
        return path

    # ================================================================
    def set_status(self, msg):
        self.status.configure(text=msg)

    def show_help(self):
        w = tk.Toplevel(self)
        w.title("How to use Rocket Tracker")
        w.configure(bg=PANEL)
        txt = tk.Text(w, width=86, height=34, bg=PANEL, fg=FG, relief="flat",
                      padx=16, pady=16, wrap="word", font=("Helvetica", 11))
        txt.insert("1.0", __doc__.strip())
        txt.configure(state="disabled")
        txt.pack(fill="both", expand=True)


def main():
    video = sys.argv[1] if len(sys.argv) > 1 else None
    start = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    app = RocketTrackerApp(video, start)
    app.mainloop()


if __name__ == "__main__":
    main()
