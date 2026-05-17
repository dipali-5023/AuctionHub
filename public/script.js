// ------------------------------
// INITIALIZATION
// ------------------------------
document.addEventListener("DOMContentLoaded", () => {
    // Test localStorage availability immediately
    try {
        const testKey = "__test__";
        localStorage.setItem(testKey, "test");
        const testValue = localStorage.getItem(testKey);
        localStorage.removeItem(testKey);

        if (testValue !== "test") {
            console.error("localStorage is not working properly");
            alert("Warning: Browser storage is not working. Please disable private/incognito mode or check browser settings.");
        } else {
            console.log("✓ localStorage is working");
        }
    } catch (e) {
        console.error("localStorage is disabled:", e);
        alert("localStorage is disabled. Please enable it in browser settings or disable private/incognito mode.");
    }

    // Initialize password toggles
    setupPasswordToggle("loginPassword", "toggleLoginPassword");
    setupPasswordToggle("signupPassword", "toggleSignupPassword");
    setupPasswordToggle("confirmPassword", "toggleConfirmPassword");

    // User must start from login page - no auto-redirect
    // This ensures proper flow: login → role selection → buyer/seller page

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('signup') === 'true') {
        showSignup();
    } else {
        showLogin();
    }
});

// ------------------------------
// SWITCH LOGIN & SIGNUP FORMS
// ------------------------------
function showSignup() {
    document.getElementById("loginFormElement").classList.remove("active");
    document.getElementById("signupFormElement").classList.add("active");

    document.getElementById("loginTab").classList.remove("active");
    document.getElementById("signupTab").classList.add("active");

    // Clear any error messages
    clearErrors();
}

function showLogin() {
    document.getElementById("signupFormElement").classList.remove("active");

    document.getElementById("loginFormElement").classList.add("active");

    document.getElementById("signupTab").classList.remove("active");
    document.getElementById("loginTab").classList.add("active");

    // Clear any error messages
    clearErrors();
}

// ------------------------------
// SIGNUP (SERVER)
// ------------------------------
document.getElementById("signupFormElement").addEventListener("submit", async (e) => {
    e.preventDefault();

    // Clear any existing session to prevent contamination
    localStorage.removeItem("auctionUser");
    localStorage.removeItem("username");
    localStorage.removeItem("userEmail");
    localStorage.removeItem("userRole");

    const full_name = document.getElementById("signupFullName").value.trim();
    const username = document.getElementById("signupName").value.trim();
    const email = document.getElementById("signupEmail").value.trim();
    const phone = document.getElementById("signupPhone").value.trim();
    const password = document.getElementById("signupPassword").value;
    const confirmPassword = document.getElementById("confirmPassword").value;

    // Client-side validation: Check ALL fields
    if (!full_name || !username || !email || !phone || !password || !confirmPassword) {
        return showAlert("All fields are mandatory. Please fill in all details.");
    }

    if (password !== confirmPassword) {
        return showAlert("Passwords do not match");
    }

    if (password.length < 6) {
        return showAlert("Password must be at least 6 characters");
    }

    // Show loading state
    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.textContent = "Creating account...";
    submitBtn.disabled = true;

    let res;
    try {
        res = await fetch("/api/auth/signup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                full_name, username, email, phone, password, confirmPassword
            })
        });
    } catch (err) {
        console.error("Signup fetch error:", err);
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
        return showAlert("Cannot connect to server. Please try again.");
    }

    let data;
    try {
        data = await res.json();
    } catch (err) {
        console.error("JSON parse error:", err);
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
        return showAlert("Invalid server response");
    }

    submitBtn.textContent = originalText;
    submitBtn.disabled = false;

    if (!data.success) {
        return showAlert(data.message || "Signup failed");
    }

    showAlert("Signup successful! Please login.", "success");

    // Clear the form
    document.getElementById("signupFormElement").reset();
    document.getElementById("strengthBar").style.width = "0%";
    document.getElementById("strengthText").textContent = "";

    // Check if email verification is required
    if (data.next && data.next.includes("verify")) {
        setTimeout(() => {
            window.location.href = data.next + "?email=" + encodeURIComponent(email);
        }, 1200);
    } else {
        // Switch to login tab after 1.5 seconds
        setTimeout(() => {
            showLogin();
        }, 1500);
    }
});

// ------------------------------
// LOGIN (SERVER)
// ------------------------------
document.getElementById("loginFormElement").addEventListener("submit", async (e) => {
    e.preventDefault();

    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;

    // Client-side validation
    if (!username || !password) {
        return showAlert("Please enter username and password");
    }

    // Show loading state
    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.textContent = "Logging in...";
    submitBtn.disabled = true;

    let res;
    try {
        res = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ username, password })
        });
    } catch (err) {
        console.error("Login fetch error:", err);
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
        return showAlert("Cannot connect to server. Please try again.");
    }

    let data;
    try {
        data = await res.json();
    } catch (err) {
        console.error("JSON parse error:", err);
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
        return showAlert("Server error. Try again.");
    }

    if (!data.success) {
        console.error("Login failed:", data.message);
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
        return showAlert(data.message || "Invalid username or password");
    }

    console.log("Full login response:", data);

    let userData;

    if (data.user) {
        userData = {
            id: data.user.id || data.user.user_id || data.user.userId || Date.now(),
            username: data.user.username || data.user.user_name || username,
            email: data.user.email || "",
            fullName: data.user.fullName || data.user.full_name || data.user.name || "",
            phone: data.user.phone || ""
        };
    } else if (data.username) {
        userData = {
            id: data.id || data.userId || Date.now(),
            username: data.username,
            email: data.email || "",
            fullName: data.full_name || data.fullName || "",
            phone: data.phone || ""
        };
    } else {
        console.error("Cannot find user data in response:", data);
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;
        return showAlert("Server error: No user data received. Please try again.");
    }

    console.log("Prepared user data:", userData);

    // Store user data
    let stored = false;
    for (let i = 0; i < 3; i++) {
        try {
            localStorage.setItem("auctionUser", JSON.stringify(userData));

            const verification = localStorage.getItem("auctionUser");

            if (verification) {
                const parsed = JSON.parse(verification);
                if (parsed && parsed.username === userData.username) {
                    console.log("✓ User data stored successfully on attempt", i + 1);
                    stored = true;
                    break;
                }
            }
        } catch (err) {
            console.error("localStorage attempt", i + 1, "failed:", err);
        }
    }

    if (!stored) {
        console.error("All localStorage attempts failed");
        submitBtn.textContent = originalText;
        submitBtn.disabled = false;

        try {
            localStorage.setItem("test", "test");
            localStorage.removeItem("test");
            return showAlert("Failed to save session. Please check browser settings or disable private mode.");
        } catch (e) {
            return showAlert("localStorage is disabled. Please enable it in browser settings or disable private/incognito mode.");
        }
    }

    showAlert("Login successful! Redirecting...", "success");
    submitBtn.textContent = "Redirecting...";

    // Redirect to role selection page
    setTimeout(() => {
        window.location.replace("role.html");
    }, 1500);
});

// ------------------------------
// PASSWORD STRENGTH
// ------------------------------
const passwordInput = document.getElementById("signupPassword");
const strengthBar = document.getElementById("strengthBar");
const strengthText = document.getElementById("strengthText");

if (passwordInput) {
    passwordInput.addEventListener("input", () => {
        const value = passwordInput.value;

        if (!value) {
            strengthBar.style.width = "0%";
            strengthText.textContent = "";
            return;
        }

        const strength = getPasswordStrength(value);

        strengthBar.style.width = strength.percent + "%";
        strengthBar.style.background = strength.color;
        strengthText.textContent = strength.label;
        strengthText.style.color = strength.color;
    });
}

function getPasswordStrength(password) {
    let score = 0;

    if (password.length >= 8) score++;
    if (/[A-Z]/.test(password)) score++;
    if (/[a-z]/.test(password)) score++;
    if (/\d/.test(password)) score++;
    if (/[@$!%*?&]/.test(password)) score++;

    return [
        { percent: 20, color: "red", label: "Weak" },
        { percent: 40, color: "orange", label: "Fair" },
        { percent: 60, color: "#e6c300", label: "Medium" },
        { percent: 80, color: "#3ba55d", label: "Strong" },
        { percent: 100, color: "#007bff", label: "Very Strong" }
    ][score - 1] || { percent: 10, color: "red", label: "Too Weak" };
}

// ------------------------------
// PASSWORD MATCH VALIDATION
// ------------------------------
const confirmPasswordInput = document.getElementById("confirmPassword");
if (confirmPasswordInput) {
    confirmPasswordInput.addEventListener("input", () => {
        const password = document.getElementById("signupPassword").value;
        const confirmPassword = confirmPasswordInput.value;
        const signupError = document.getElementById("signupError");

        if (confirmPassword && password !== confirmPassword) {
            signupError.textContent = "Passwords do not match";
        } else {
            signupError.textContent = "";
        }
    });
}

// ------------------------------
// PASSWORD TOGGLE HELPER
// ------------------------------
function setupPasswordToggle(inputId, iconId) {
    const passwordInput = document.getElementById(inputId);
    const toggleIcon = document.getElementById(iconId);

    if (passwordInput && toggleIcon) {
        toggleIcon.addEventListener("click", () => {
            const type = passwordInput.getAttribute("type") === "password" ? "text" : "password";
            passwordInput.setAttribute("type", type);
            
            // Toggle icon classes
            toggleIcon.classList.toggle("fa-eye");
            toggleIcon.classList.toggle("fa-eye-slash");
        });
    }
}

// ------------------------------
// GLOBAL ALERT
// ------------------------------
function showAlert(message, type = "error") {
    const alertBox = document.getElementById("alertBox");

    alertBox.textContent = message;
    alertBox.style.background = type === "error" ? "#ff4d4d" : "#4CAF50";
    alertBox.classList.add("show");

    setTimeout(() => alertBox.classList.remove("show"), 3000);
}

// ------------------------------
// CLEAR ERROR MESSAGES
// ------------------------------
function clearErrors() {
    const errorElements = document.querySelectorAll(".error, .success");
    errorElements.forEach(element => {
        if (element) element.textContent = "";
    });

    if (strengthBar) strengthBar.style.width = "0%";
    if (strengthText) strengthText.textContent = "";
}

// ------------------------------
// CLEAR OLD SESSION ON PAGE LOAD
// ------------------------------
// Clear any existing session when user visits login page
// This ensures users always start fresh from login
window.addEventListener("load", () => {
    // Session clearing removed to prevent unintended logout on index.html refresh
    console.log("Index page loaded - checking session...");
});