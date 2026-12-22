"""The small window while the engines start. Tk belongs to the thread that made it, so other threads only leave notes."""
import ctypes
import os
import time
import tkinter as tk

BG, GOLD, DIM, TEXT, SOFT = "#111830", "#F3C969", "#4A4640", "#F4EFE2", "#A9B0C6"


class Splash:
    def __init__(self):
        if os.name == "nt":
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(1)
            except (AttributeError, OSError):
                pass
        self.root = r = tk.Tk()
        r.withdraw()
        self.k = k = max(1.0, r.winfo_fpixels("1i") / 96)
        w, h = int(440 * k), int(250 * k)
        r.overrideredirect(True)
        r.title("Tabula is starting")
        r.geometry(f"{w}x{h}+{(r.winfo_screenwidth() - w) // 2}+{(r.winfo_screenheight() - h) // 2}")
        self.c = c = tk.Canvas(r, width=w, height=h, bg=BG, highlightthickness=0)
        c.pack()
        x, y, s = 40 * k, 62 * k, 34 * k
        for i, j, col in ((0, 0, GOLD), (1, 1, GOLD), (1, 0, DIM), (0, 1, DIM)):
            c.create_rectangle(x + i * s, y + j * s, x + (i + 1) * s, y + (j + 1) * s, fill=col, width=0)
        px = lambda n: -int(n * k)      # noqa: E731
        c.create_text(x + 2 * s + 24 * k, y + s, text="Tabula", anchor="w", fill=TEXT, font=("Segoe UI Semibold", px(44)))
        self.line = c.create_text(x, 178 * k, text="Starting", anchor="w", fill=SOFT, font=("Segoe UI", px(15)))
        self.x0, self.x1, self.y = x, w - x, 204 * k
        c.create_rectangle(self.x0, self.y, self.x1, self.y + 3 * k, fill="#26304F", width=0)
        self.bar = c.create_rectangle(0, 0, 0, 0, fill=GOLD, width=0)
        self.text, self.done, self.t0 = "Starting", False, time.time()
        r.deiconify()
        r.attributes("-topmost", True)
        self.tick()

    def say(self, text):
        self.text = text

    def close(self):
        self.done = True

    def tick(self):
        if self.done:
            self.root.destroy()
            return
        self.c.itemconfig(self.line, text=self.text)
        t = ((time.time() - self.t0) % 1.7) / 1.7
        t = t * t * (3 - 2 * t)
        span, wide = self.x1 - self.x0, (self.x1 - self.x0) * 0.3
        a = self.x0 - wide + (span + wide) * t
        self.c.coords(self.bar, max(self.x0, a), self.y, max(self.x0, min(self.x1, a + wide)), self.y + 3 * self.k)
        self.root.after(16, self.tick)

    def loop(self):
        self.root.mainloop()
