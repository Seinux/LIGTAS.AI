const resetPasswordForm = document.getElementById('resetPasswordForm');

if (resetPasswordForm) {
    const passwordInput = document.getElementById('password');
    const confirmPasswordInput = document.getElementById('confirmPassword');
    const message = document.getElementById('resetPasswordMessage');
    const submitButton = document.getElementById('resetPasswordButton');
    const token = new URLSearchParams(window.location.search).get('token');

    if (!token) {
        message.textContent =
            'This password reset link is invalid or has expired.';
        message.classList.add('error');
        submitButton.disabled = true;
    } else {
        window.history.replaceState(null, '', '/reset-password');
    }

    resetPasswordForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (!token) return;

        if (passwordInput.value !== confirmPasswordInput.value) {
            message.textContent = 'Passwords do not match.';
            message.className = 'message error';
            return;
        }

        message.textContent = '';
        message.className = 'message';
        submitButton.disabled = true;
        submitButton.textContent = 'Resetting...';

        try {
            const response = await fetch('/auth/reset-password', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'same-origin',
                body: JSON.stringify({
                    token,
                    password: passwordInput.value
                })
            });
            const data = await response.json();

            if (!response.ok) {
                message.textContent =
                    data.message || 'Could not reset your password.';
                message.classList.add('error');
                return;
            }

            message.textContent = data.message;
            message.classList.add('success');
            passwordInput.disabled = true;
            confirmPasswordInput.disabled = true;

            setTimeout(() => {
                window.location.href = '/login';
            }, 1500);
        } catch (error) {
            console.error('Password reset error:', error);
            message.textContent =
                'Unable to connect to the server. Please try again.';
            message.classList.add('error');
        } finally {
            if (token) {
                submitButton.disabled = false;
                submitButton.textContent = 'Reset password';
            }
        }
    });
}
