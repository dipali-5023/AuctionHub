// ------------------------------
// READ PARAMS FROM URL
// ------------------------------
const params = new URLSearchParams(window.location.search);
const email = params.get("email");
const username = params.get("username");

// Autofill email
document.getElementById("email").value = email || "";

// Save username for session (same format used in login & buyer pages)
if (username) {
    localStorage.setItem("username", username);
    localStorage.setItem("userEmail", email);
}


// ------------------------------
// TIMER
// ------------------------------
let timer = 60;
let interval = null;

function startTimer() {
    const btn = document.getElementById("resendBtn");
    btn.disabled = true;

    interval = setInterval(() => {
        document.getElementById("timerText").innerText = `Resend available in ${timer} sec`;
        timer--;

        if (timer <= 0) {
            clearInterval(interval);
            document.getElementById("timerText").innerText = "";
            btn.disabled = false;
        }
    }, 1000);
}

startTimer();


// ------------------------------
// VERIFY OTP
// ------------------------------
async function verifyOTP() {
    const otp = document.getElementById("otp").value.trim();
    const msg = document.getElementById("otpMessage");

    if (!otp) {
        msg.innerText = "Enter OTP";
        return;
    }

    let res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp })
    });

    let data;
    try {
        const text = await res.text();
        data = JSON.parse(text);
    } catch {
        msg.innerText = "Invalid server response.";
        return;
    }

    msg.innerText = data.message;

    if (data.success) {
        // Store user session data correctly
        if (data.user) {
            localStorage.setItem("auctionUser", JSON.stringify(data.user));
            console.log("✓ User session established after signup:", data.user);
        }

        setTimeout(() => {
            window.location.href = "role.html";
        }, 1200);
    }
}


// ------------------------------
// RESEND OTP
// ------------------------------
async function resendOTP() {
    const msg = document.getElementById("otpMessage");

    let res = await fetch("/api/auth/resend-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
    });

    let data;
    try {
        const text = await res.text();
        data = JSON.parse(text);
    } catch {
        msg.innerText = "Server error.";
        return;
    }

    msg.innerText = data.message;

    clearInterval(interval);
    timer = 60;
    startTimer();
}
