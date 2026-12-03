import os
os.environ["EVENTLET_NO_GREENDNS"] = "yes"
import eventlet
eventlet.monkey_patch()
from flask import Flask, send_from_directory, render_template, request, session, redirect, url_for, render_template_string
from flask_cors import CORS
from flask_socketio import SocketIO
from socketio_init import socketio
from datetime import timedelta
from routes.music import music_bp
from routes.report import report_bp
from routes.admin import admin_bp
from routes.account_guard import account_guard_bp
from routes.pwa import pwa_bp
from routes.tab_shell import tab_shell_bp

from dotenv import load_dotenv
load_dotenv()

import os

from routes.basic import basic_bp
from routes.auth import auth_bp
from routes.posts import posts_bp
from routes.social import social_bp
from routes.profile import profile_bp
from routes.explore import explore_bp
from routes.reels import reels_bp, init_reels_db
from routes.create import create_bp
from routes.editor_temp_cleanup import start_editor_temp_cleanup_worker
from routes.editor_temp_cleanup import schedule_editor_temp_cleanup
from routes.editor import editor_bp
from routes.stories import stories_bp
from routes.messages_socket import messages_bp
from routes.call_socket import call_bp
from routes.auth import oauth
import auth_backend
import routes.call_socket
import routes.presence_socket
import sqlite3

app = Flask(__name__)

app.secret_key = "kuch_strong_secret_key"
app.config["SECRET_KEY"] = "kuch_strong_secret_key"

# Session 30 din tak login rakhega
app.permanent_session_lifetime = timedelta(days=365)

CORS(app, supports_credentials=True)


app.config["GOOGLE_CLIENT_ID"] = os.environ.get("GOOGLE_CLIENT_ID")
app.config["GOOGLE_CLIENT_SECRET"] = os.environ.get("GOOGLE_CLIENT_SECRET")

socketio.init_app(app)

# EDITOR TEMP AUTO CLEANUP WORKER
start_editor_temp_cleanup_worker()

# DATABASE INIT
auth_backend.init_users_db()
auth_backend.init_posts_db()
auth_backend.init_posts_extras()
auth_backend.init_notifications_db()
init_reels_db()
oauth.init_app(app)

# BLUEPRINTS
app.register_blueprint(basic_bp)
app.register_blueprint(auth_bp, url_prefix="/auth")
app.register_blueprint(posts_bp, url_prefix="/posts")
app.register_blueprint(social_bp, url_prefix="/social")
app.register_blueprint(profile_bp)
app.register_blueprint(explore_bp)
app.register_blueprint(reels_bp)
app.register_blueprint(create_bp)
app.register_blueprint(editor_bp)
app.register_blueprint(stories_bp, url_prefix="/stories")
app.register_blueprint(messages_bp)
app.register_blueprint(call_bp)
app.register_blueprint(music_bp)
app.register_blueprint(report_bp)
app.register_blueprint(admin_bp)
app.register_blueprint(account_guard_bp)
app.register_blueprint(pwa_bp)
app.register_blueprint(tab_shell_bp)

@app.route("/")
def home():
    return render_template("splash.html")


if __name__ == "__main__":
    socketio.run(app, host="0.0.0.0", port=5000, debug=True)
