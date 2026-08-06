import { signInWithEmail, signUpWithEmail, signInWithGoogle, getCurrentUser } from '../appSupabase.js';

let authMode = 'signin'; // 'signin' | 'signup'

document.addEventListener('DOMContentLoaded', async () => {
  // A pass token in the URL belongs to the dedicated Scanner Pass page.
  const params = new URLSearchParams(window.location.search);
  const tokenParam = params.get('token') || params.get('pass');
  if (tokenParam) {
    window.location.href = `./pass.html?token=${encodeURIComponent(tokenParam)}`;
    return;
  }

  // Already logged in? Go to app
  const user = await getCurrentUser();
  if (user) {
    window.location.href = './index.html';
    return;
  }

  const tabSignIn = document.getElementById('tabSignIn');
  const tabSignUp = document.getElementById('tabSignUp');
  const googleAuthBtn = document.getElementById('googleAuthBtn');
  const authSubmitBtn = document.getElementById('authSubmitBtn');
  const authForm = document.getElementById('authForm');
  const authMessage = document.getElementById('authMessage');

  // Tab switching
  tabSignIn.addEventListener('click', () => {
    authMode = 'signin';
    tabSignIn.classList.add('active');
    tabSignUp.classList.remove('active');
    authSubmitBtn.textContent = 'Sign In';
    clearMessage();
  });

  tabSignUp.addEventListener('click', () => {
    authMode = 'signup';
    tabSignUp.classList.add('active');
    tabSignIn.classList.remove('active');
    authSubmitBtn.textContent = 'Create Account';
    clearMessage();
  });

  // Google OAuth
  googleAuthBtn.addEventListener('click', async () => {
    clearMessage();
    showMessage('Redirecting to Google...', 'info');
    const { error } = await signInWithGoogle();
    if (error) {
      showMessage(error.message || 'Google Sign-In failed.', 'error');
    }
  });

  // Form submit
  authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearMessage();

    const email = document.getElementById('emailInput').value.trim();
    const password = document.getElementById('passwordInput').value;

    if (!email || !password) {
      showMessage('Please enter your email and password.', 'error');
      return;
    }
    if (authMode === 'signup' && password.length < 6) {
      showMessage('Password must be at least 6 characters.', 'error');
      return;
    }

    authSubmitBtn.disabled = true;

    try {
      if (authMode === 'signup') {
        showMessage('Creating your account...', 'info');
        const { data, error } = await signUpWithEmail(email, password);
        if (error) {
          showMessage(error.message || 'Sign up failed.', 'error');
          authSubmitBtn.disabled = false;
          return;
        }
        if (data?.user && !data?.session) {
          showMessage('✅ Account created! Check your email to confirm, then sign in.', 'success');
          authSubmitBtn.disabled = false;
          return;
        }
        showMessage('✅ Account created! Redirecting...', 'success');
        setTimeout(() => { window.location.href = './index.html'; }, 800);
      } else {
        showMessage('Signing in...', 'info');
        const { data, error } = await signInWithEmail(email, password);
        if (error) {
          showMessage(error.message || 'Sign in failed.', 'error');
          authSubmitBtn.disabled = false;
          return;
        }
        showMessage('✅ Success! Redirecting...', 'success');
        setTimeout(() => { window.location.href = './index.html'; }, 600);
      }
    } catch (err) {
      showMessage('An unexpected error occurred.', 'error');
      authSubmitBtn.disabled = false;
    }
  });

  function showMessage(msg, type) {
    authMessage.textContent = msg;
    authMessage.classList.remove('hidden');
    authMessage.style.color = type === 'error' ? '#dc2626' : type === 'success' ? '#16a34a' : '#4f46e5';
  }

  function clearMessage() {
    authMessage.textContent = '';
    authMessage.classList.add('hidden');
    document.getElementById('authSubmitBtn').disabled = false;
  }
});
