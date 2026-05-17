/**
 * Shared Announcement Handler for Buyer and Seller Pages
 * Listens for admin announcements via Socket.IO and displays banner
 */

const socket = io("http://localhost:5000");

// Store dismissed announcements
const dismissedAnnouncements = JSON.parse(localStorage.getItem('dismissedAnnouncements') || '[]');

// Get user role from localStorage
function getUserRole() {
    const role = localStorage.getItem('userRole');
    return role || 'buyer'; // Default to buyer
}

// Create announcement banner
function showAnnouncementBanner(message, targetRole, id = null) {
    // Check if already dismissed
    const announcementId = id || btoa(unescape(encodeURIComponent(message))).substring(0, 32);
    if (dismissedAnnouncements.includes(announcementId)) {
        return;
    }

    // Check if this announcement is for the current user's role
    const currentRole = getUserRole();
    if (targetRole !== 'all' && targetRole !== currentRole) {
        return; // Not for this user
    }

    // Role-specific display
    if (currentRole === 'seller') {
        showSellerPopup(message, announcementId);
        return;
    }

    // Convert message to uppercase for emphasis (for Buyer banner)
    const upperMessage = message.toUpperCase();

    // Create banner element with enhanced design
    const banner = document.createElement('div');
    // ... rest of builder banner logic (remains mostly same but I'll update it for clarity)
    banner.className = 'admin-announcement-banner';
    banner.innerHTML = `
        <div class="announcement-content">
            <div class="announcement-icon-wrapper">
                <i class="fas fa-bullhorn announcement-icon-animated"></i>
            </div>
            <div class="announcement-body">
                <div class="announcement-title">📢 ADMIN ANNOUNCEMENT</div>
                <div class="announcement-text">${upperMessage}</div>
            </div>
            <button class="announcement-close" onclick="dismissAnnouncement('${announcementId}')">
                <i class="fas fa-times"></i>
            </button>
        </div>
        <div class="announcement-progress-bar"></div>
    `;

    // Add to page
    document.body.prepend(banner);

    // Add body class to adjust page layout
    document.body.classList.add('has-announcement');

    // Animate progress bar
    const progressBar = banner.querySelector('.announcement-progress-bar');
    if (progressBar) progressBar.style.animation = 'progress 10s linear';

    // Persistent until manual dismissal
}

// Show popup for sellers
function showSellerPopup(message, announcementId) {
    // Check if already shown in this session
    if (sessionStorage.getItem('seller_announcement_' + announcementId)) {
        return;
    }

    const modalOverlay = document.createElement('div');
    modalOverlay.className = 'announcement-popup-overlay';
    modalOverlay.innerHTML = `
        <div class="announcement-popup-content">
            <div class="popup-header">
                <div class="popup-icon">🔔</div>
                <h3>Important Announcement</h3>
            </div>
            <div class="popup-body">
                <p>${message}</p>
            </div>
            <div class="popup-footer">
                <button class="popup-btn" onclick="closeSellerPopup('${announcementId}')">Got it!</button>
            </div>
        </div>
    `;

    document.body.appendChild(modalOverlay);
    sessionStorage.setItem('seller_announcement_' + announcementId, 'true');
}

window.closeSellerPopup = function (announcementId) {
    const overlay = document.querySelector('.announcement-popup-overlay');
    if (overlay) {
        overlay.style.opacity = '0';
        setTimeout(() => overlay.remove(), 300);
    }
};

// Dismiss announcement
function dismissAnnouncement(announcementId, saveToDismissed = true) {
    const banner = document.querySelector('.admin-announcement-banner');
    if (banner) {
        banner.style.animation = 'slideUp 0.3s ease-out';
        setTimeout(() => {
            banner.remove();
            document.body.classList.remove('has-announcement');
        }, 300);
    }

    if (saveToDismissed) {
        dismissedAnnouncements.push(announcementId);
        localStorage.setItem('dismissedAnnouncements', JSON.stringify(dismissedAnnouncements));
    }
}

// Listen for new announcements
socket.on('newAnnouncement', (data) => {
    console.log('📢 New announcement received:', data);
    showAnnouncementBanner(data.message, data.targetRole, data.id);
});

// Fetch recent announcements on page load
async function loadRecentAnnouncements() {
    try {
        const response = await fetch('http://localhost:5000/api/admin/announcements/recent');
        const announcements = await response.json();

        // Show the most recent announcement (if any)
        if (announcements.length > 0) {
            const latest = announcements[0];
            showAnnouncementBanner(latest.message, latest.target_role, latest.id);
        }
    } catch (err) {
        console.error('Failed to load recent announcements:', err);
    }
}

// Load announcements when page loads
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadRecentAnnouncements);
} else {
    loadRecentAnnouncements();
}

// Add CSS styles
const announcementStyles = document.createElement('style');
announcementStyles.textContent = `
    .admin-announcement-banner {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 50%, #f093fb 100%);
        color: white;
        padding: 0;
        box-shadow: 0 8px 32px rgba(102, 126, 234, 0.6);
        z-index: 99999;
        animation: slideDown 0.5s cubic-bezier(0.68, -0.55, 0.265, 1.55);
        overflow: hidden;
    }

    .announcement-content {
        padding: 20px 30px;
        display: flex;
        align-items: center;
        gap: 20px;
        position: relative;
    }

    .announcement-icon-wrapper {
        background: rgba(255, 255, 255, 0.2);
        width: 60px;
        height: 60px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2);
        animation: pulse 2s infinite;
    }

    .announcement-icon-animated {
        font-size: 28px;
        animation: swing 1s ease-in-out infinite;
    }

    .announcement-body {
        flex: 1;
    }

    .announcement-title {
        font-size: 14px;
        font-weight: 700;
        opacity: 0.9;
        margin-bottom: 8px;
        letter-spacing: 2px;
        text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
    }

    .announcement-text {
        font-size: 20px;
        font-weight: 700;
        line-height: 1.4;
        text-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
        letter-spacing: 1px;
    }

    .announcement-close {
        background: rgba(255, 255, 255, 0.25);
        border: 2px solid rgba(255, 255, 255, 0.4);
        color: white;
        width: 40px;
        height: 40px;
        border-radius: 50%;
        cursor: pointer;
        transition: all 0.3s;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 18px;
    }

    .announcement-close:hover {
        background: rgba(255, 255, 255, 0.4);
        transform: scale(1.15) rotate(90deg);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    }

    .announcement-progress-bar {
        position: absolute;
        bottom: 0;
        left: 0;
        height: 4px;
        background: linear-gradient(90deg, #ffd700, #ffed4e, #ffd700);
        width: 100%;
        transform-origin: left;
    }

    @keyframes slideDown {
        from {
            transform: translateY(-100%);
            opacity: 0;
        }
        to {
            transform: translateY(0);
            opacity: 1;
        }
    }

    @keyframes slideUp {
        from {
            transform: translateY(0);
            opacity: 1;
        }
        to {
            transform: translateY(-100%);
            opacity: 0;
        }
    }

    @keyframes pulse {
        0%, 100% { 
            transform: scale(1);
            box-shadow: 0 4px 15px rgba(255, 255, 255, 0.3);
        }
        50% { 
            transform: scale(1.1);
            box-shadow: 0 4px 25px rgba(255, 255, 255, 0.6);
        }
    }

    @keyframes swing {
        0%, 100% { transform: rotate(-15deg); }
        50% { transform: rotate(15deg); }
    }

    @keyframes progress {
        from { transform: scaleX(1); }
        to { transform: scaleX(0); }
    }

    /* Adjust page content when announcement is shown */
    body.has-announcement {
        padding-top: 100px;
        transition: padding-top 0.3s ease;
    }

    @media (max-width: 768px) {
        .announcement-content {
            padding: 15px 20px;
            gap: 15px;
        }

        .announcement-icon-wrapper {
            width: 50px;
            height: 50px;
        }

        .announcement-icon-animated {
            font-size: 22px;
        }

        .announcement-title {
            font-size: 12px;
        }

        .announcement-text {
            font-size: 16px;
        }

        body.has-announcement {
            padding-top: 90px;
        }
    }

    /* Seller Popup Styles */
    .announcement-popup-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.7);
        backdrop-filter: blur(5px);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 100000;
        animation: fadeIn 0.3s ease-out;
    }

    .announcement-popup-content {
        background: white;
        width: 90%;
        max-width: 500px;
        border-radius: 24px;
        padding: 40px;
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
        text-align: center;
        animation: modalScale 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
    }

    .popup-header {
        margin-bottom: 25px;
    }

    .popup-icon {
        font-size: 64px;
        margin-bottom: 15px;
        animation: wave 2s infinite;
    }

    .popup-header h3 {
        color: #1e293b;
        font-size: 24px;
        font-weight: 800;
    }

    .popup-body {
        margin-bottom: 30px;
        color: #64748b;
        line-height: 1.6;
        font-size: 18px;
    }

    .popup-footer .popup-btn {
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        color: white;
        border: none;
        padding: 15px 40px;
        border-radius: 12px;
        font-weight: 700;
        font-size: 16px;
        cursor: pointer;
        transition: all 0.3s;
        box-shadow: 0 10px 15px -3px rgba(102, 126, 234, 0.4);
    }

    .popup-footer .popup-btn:hover {
        transform: translateY(-3px);
        box-shadow: 0 20px 25px -5px rgba(102, 126, 234, 0.5);
    }

    @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }

    @keyframes modalScale {
        from { transform: scale(0.8); opacity: 0; }
        to { transform: scale(1); opacity: 1; }
    }

    @keyframes wave {
        0%, 100% { transform: rotate(0deg); }
        25% { transform: rotate(10deg); }
        75% { transform: rotate(-10deg); }
    }
`;
document.head.appendChild(announcementStyles);

console.log('✅ Announcement handler initialized');
