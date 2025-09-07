import cloudinary
from cloudinary.uploader import upload

# Configure Cloudinary
cloudinary.config( 
    cloud_name="dwkqvqvdj", 
    api_key="571814121297629", 
    api_secret="2p33PcMJGIzWLKffQNqUXNxr6Ws"
)

# Provide the file path for the video
video_path = "C:\\Users\\ARX56\\OneDrive\\Desktop\\InteligentGuardReact\\client\\public\\processed_videos\\processed_video.mp4"

# Upload video to Cloudinary with the resource_type set to "video"
response = upload(video_path, resource_type="video")

# Print the Cloudinary response
print(response)
