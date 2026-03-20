import requests

api_key = 'AIzaSyBsxEHlTKX1fsA3P9KqgrVQ6xnY84ExLyg'
url = f'https://generativelanguage.googleapis.com/v1/models?key={api_key}'

try:
    response = requests.get(url)
    print(f"Status Code: {response.status_code}")
    if response.status_code == 200:
        result = response.json()
        models = result.get('models', [])
        for model in models:
            name = model.get('name')
            supported_methods = model.get('supportedGenerationMethods', [])
            if 'generateContent' in supported_methods:
                print(f"Model: {name}, Methods: {supported_methods}")
    else:
        print("Error:", response.text)
except Exception as e:
    print("Exception:", str(e))