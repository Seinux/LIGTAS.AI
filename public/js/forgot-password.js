const forgotPasswordForm = document.getElementById('forgotPasswordForm');

if (forgotPasswordForm) {
    const emailInput = document.getElementById('email');
    const message = document.getElementById('forgotPasswordMessage');
    const submitButton = document.getElementById('forgotPasswordButton');

    forgotPasswordForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        message.textContent = '';
        message.className = 'message';
        submitButton.disabled = true;
        submitButton.textContent = 'Sending...';

        try {
            const response = await fetch('/auth/forgot-password', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ email: emailInput.value.trim() })
            });
            const data = await response.json();

            if (!response.ok) {
                message.textContent =
                    data.message || 'Could not process your request.';
                message.classList.add('error');
                return;
            }

            message.textContent = data.message;
            message.classList.add('success');
        } catch (error) {
            console.error('Password reset request error:', error);
            message.textContent =
                'Unable to connect to the server. Please try again.';
            message.classList.add('error');
        } finally {
            submitButton.disabled = false;
            submitButton.textContent = 'Send reset link';
        }
    });
}
