// Theme Management
const THEME_KEY = "auctionHubTheme";

const themeStyles = `
/* Global Theme Transitions */
* { transition: background-color 0.3s ease, border-color 0.3s ease, color 0.1s ease !important; }

/* Dark Theme Enforcements (Applies when body DOES NOT have .light-mode) */
body:not(.light-mode) {
    background: radial-gradient(circle at 50% 50%, #1e293b 0%, #080c14 100%) !important;
    background-attachment: fixed !important;
    color: #f8fafc !important;
}

body:not(.light-mode) .main-header,
body:not(.light-mode) .top-nav,
body:not(.light-mode) .glass-card,
body:not(.light-mode) .bid-card,
body:not(.light-mode) .auction-card,
body:not(.light-mode) .stat-card,
body:not(.light-mode) .stat-box,
body:not(.light-mode) .card-body,
body:not(.light-mode) .container,
body:not(.light-mode) .footer,
body:not(.light-mode) footer,
body:not(.light-mode) .categories-btn,
body:not(.light-mode) .mega-menu,
body:not(.light-mode) .category-dropdown,
body:not(.light-mode) .trust-badges,
body:not(.light-mode) .user-profile,
body:not(.light-mode) .modal-box,
body:not(.light-mode) .modal-header,
body:not(.light-mode) .modal-body,
body:not(.light-mode) .info-group,
body:not(.light-mode) .seller-info {
    background-color: rgba(30, 41, 59, 0.8) !important;
    background: rgba(30, 41, 59, 0.8) !important;
    backdrop-filter: blur(12px) !important;
    color: #f8fafc !important;
    border-color: rgba(255, 255, 255, 0.1) !important;
}

body:not(.light-mode) .trust-badges {
    border-style: solid !important;
    border-width: 1px !important;
}

body:not(.light-mode) .menu-column h3,
body:not(.light-mode) .menu-column a {
    color: #f8fafc !important;
}

body:not(.light-mode) .menu-column a:hover {
    color: #7c3aed !important;
}

body:not(.light-mode) h1, 
body:not(.light-mode) h2, 
body:not(.light-mode) h3, 
body:not(.light-mode) .card-title,
body:not(.light-mode) .bid-card-title,
body:not(.light-mode) .bid-amount-value {
    color: #f8fafc !important;
}

body:not(.light-mode) input,
body:not(.light-mode) select,
body:not(.light-mode) textarea,
body:not(.light-mode) .search-container input {
    background-color: #0f172a !important;
    color: #f8fafc !important;
    border: 1px solid #334155 !important;
}

/* Specific component fixes */
body:not(.light-mode) .bid-amount-item { background: #334155 !important; }
body:not(.light-mode) .top-nav a { color: #60a5fa !important; }
body:not(.light-mode) .bid-card-meta { color: #94a3b8 !important; }

/* Light Theme Enforcements (Applies when body HAS .light-mode) */
body.light-mode {
    background: #f8fafc !important;
    color: #0f172a !important;
}
body.light-mode .main-header { background: white !important; }
`;

function injectThemeStyles() {
    if (!document.getElementById("themeStyles")) {
        const style = document.createElement("style");
        style.id = "themeStyles";
        style.textContent = themeStyles;
        document.head.appendChild(style);
    }
}

function initTheme() {
    console.log("Initializing Theme...");
    injectThemeStyles();

    const savedTheme = localStorage.getItem(THEME_KEY);
    // If no preference, we default based on the current body class or 'dark'
    if (savedTheme === "light") {
        document.body.classList.add("light-mode");
        updateToggleIcon(true);
    } else if (savedTheme === "dark") {
        document.body.classList.remove("light-mode");
        updateToggleIcon(false);
    } else {
        // Default: If page is user.html (dark), or if we want global dark default
        // Let's stick with the current class if no preference
        const isCurrentlyLight = document.body.classList.contains("light-mode");
        updateToggleIcon(isCurrentlyLight);
    }

    // Re-enable: Global theme toggle button
    if (!document.getElementById("globalThemeToggle")) {
        createToggleBtn();
    }
}

function toggleTheme() {
    const isLight = document.body.classList.toggle("light-mode");
    localStorage.setItem(THEME_KEY, isLight ? "light" : "dark");
    updateToggleIcon(isLight);
}

function updateToggleIcon(isLight) {
    const icon = document.getElementById("themeIcon");
    if (icon) {
        if (isLight) {
            // Moon icon for dark mode toggle (currently in light mode)
            icon.innerHTML = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: white;"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`;
        } else {
            // Sun icon for light mode toggle (currently in dark mode)
            icon.innerHTML = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: white;"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>`;
        }
    }
}

function createToggleBtn() {
    const btn = document.createElement("button");
    btn.id = "globalThemeToggle";
    btn.onclick = toggleTheme;
    btn.title = "Toggle Dark/Light Mode";

    Object.assign(btn.style, {
        position: "fixed",
        bottom: "30px",
        right: "30px",
        width: "60px",
        height: "60px",
        borderRadius: "50%",
        background: "linear-gradient(135deg, #7c3aed, #c026d3)",
        border: "none",
        cursor: "pointer",
        fontSize: "28px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "0 8px 32px rgba(124, 58, 237, 0.5)",
        zIndex: "10000",
        transition: "transform 0.3s ease"
    });

    btn.onmouseenter = () => btn.style.transform = "scale(1.1) rotate(180deg)";
    btn.onmouseleave = () => btn.style.transform = "scale(1) rotate(0deg)";

    btn.innerHTML = `<span id="themeIcon" style="display: flex; align-items: center; justify-content: center;"></span>`;
    document.body.appendChild(btn);

    const isLight = document.body.classList.contains("light-mode");
    updateToggleIcon(isLight);
}

// Immediate init if script is at bottom, else DOMContentLoaded
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTheme);
} else {
    initTheme();
}
